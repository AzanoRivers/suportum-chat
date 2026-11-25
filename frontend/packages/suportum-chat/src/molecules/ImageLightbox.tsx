import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Check, Download, Link2, X } from 'lucide-react'
import { useI18n } from '../i18n'
import { useScopeRoot } from '../atoms/ScopeRootContext'
import { getScopeRoot, isEventFromScope } from '../lib/domScope'
import { addScopedListener } from '../lib/scopeEvents'

type Phase = 'loading' | 'opening' | 'open' | 'closing'

interface FlipVars {
  x: number
  y: number
  s: number
}

interface ImageLightboxProps {
  url: string
  caption?: string
  /** Rect actual de la miniatura: origen al abrir y destino al cerrar. */
  getOrigin: () => DOMRect | null
  onClosed: () => void
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

// Transform que lleva el frame final (centrado) a coincidir con la miniatura.
// max() porque la miniatura recorta con object-cover: debe cubrir su caja.
function computeFlip(origin: DOMRect | null, frame: DOMRect): FlipVars {
  if (!origin || frame.width === 0 || frame.height === 0) return { x: 0, y: 0, s: 0.9 }
  return {
    x: origin.left + origin.width / 2 - (frame.left + frame.width / 2),
    y: origin.top + origin.height / 2 - (frame.top + frame.height / 2),
    s: Math.max(origin.width / frame.width, origin.height / frame.height),
  }
}

function toAbsoluteUrl(url: string): string {
  try {
    return new URL(url, window.location.href).href
  } catch {
    return url
  }
}

export function ImageLightbox({ url, caption, getOrigin, onClosed }: ImageLightboxProps) {
  const { t } = useI18n()
  const overlayRef = useRef<HTMLDivElement>(null)
  const scope = useScopeRoot()
  const frameRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const startedRef = useRef(false)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [flip, setFlip] = useState<FlipVars>({ x: 0, y: 0, s: 1 })
  const [copied, setCopied] = useState(false)

  const text = caption?.trim() ?? ''

  const startOpening = useCallback(() => {
    const frame = frameRef.current
    if (!frame || startedRef.current) return
    startedRef.current = true
    setFlip(computeFlip(getOrigin(), frame.getBoundingClientRect()))
    setPhase(prefersReducedMotion() ? 'open' : 'opening')
  }, [getOrigin])

  // Imagen ya en cache: el evento load puede haber ocurrido antes de montar el listener.
  useLayoutEffect(() => {
    const img = imgRef.current
    if (img && img.complete && img.naturalWidth > 0) startOpening()
  }, [startOpening])

  useEffect(() => () => {
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
  }, [])

  // El overlay toma el foco al abrir: asi Escape (que solo se atiende con el foco dentro del widget) siempre cierra
  // el visor, aunque el clic que lo abrio fuera sobre un elemento no enfocable. preventScroll: no mueve la pagina.
  useEffect(() => {
    overlayRef.current?.focus({ preventScroll: true })
  }, [])

  const requestClose = useCallback(() => {
    if (phase === 'loading') { onClosed(); return }
    if (phase !== 'open') return
    if (prefersReducedMotion()) { onClosed(); return }
    const frame = frameRef.current
    if (frame) setFlip(computeFlip(getOrigin(), frame.getBoundingClientRect()))
    setPhase('closing')
  }, [phase, getOrigin, onClosed])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Solo con el foco dentro del widget (el overlay toma el foco al montar).
      if (!isEventFromScope(e, getScopeRoot(overlayRef.current))) return
      requestClose()
    }
    return addScopedListener(scope, 'keydown', onKeyDown)
  }, [requestClose, scope])

  const handleFrameAnimationEnd = (e: React.AnimationEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    if (phase === 'opening') setPhase('open')
    else if (phase === 'closing') onClosed()
  }

  const flashCopied = () => {
    setCopied(true)
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    copiedTimerRef.current = setTimeout(() => setCopied(false), 1600)
  }

  // Fallback para contextos sin Clipboard API (http en el sitio host). El textarea
  // vive dentro del overlay para conservar el scope .suportum-root.
  const legacyCopy = (value: string): boolean => {
    const host = overlayRef.current
    if (!host) return false
    const area = document.createElement('textarea')
    area.className = 'image-lightbox__copy-buffer'
    area.value = value
    host.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    host.removeChild(area)
    return ok
  }

  const handleCopy = async () => {
    const value = toAbsoluteUrl(url)
    try {
      await navigator.clipboard.writeText(value)
      flashCopied()
      return
    } catch {
      // Clipboard API no disponible o denegada: se intenta el metodo legacy.
    }
    try {
      if (legacyCopy(value)) flashCopied()
    } catch {
      // Sin forma de copiar: el boton simplemente no confirma.
    }
  }

  const handleDownload = async () => {
    const href = toAbsoluteUrl(url)
    const filename = href.split('?')[0].split('/').pop() || 'image.webp'
    try {
      const res = await fetch(href)
      if (!res.ok) {
        window.open(href, '_blank', 'noopener,noreferrer')
        return
      }
      const blob = await res.blob()
      const objectUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = objectUrl
      link.download = filename
      overlayRef.current?.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
    } catch {
      // CORS u otra falla de red: abrir la imagen en otra pestana como alternativa.
      window.open(href, '_blank', 'noopener,noreferrer')
    }
  }

  const overlayClass = ['image-lightbox', `image-lightbox--${phase}`].join(' ')
  const frameClass = ['image-lightbox__frame', `image-lightbox__frame--${phase}`].join(' ')
  const frameVars = { '--lb-x': `${flip.x}px`, '--lb-y': `${flip.y}px`, '--lb-s': flip.s } as CSSProperties

  return (
    <div
      ref={overlayRef}
      className={overlayClass}
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      onClick={requestClose}
    >
      <div
        ref={frameRef}
        className={frameClass}
        style={frameVars}
        onClick={(e) => e.stopPropagation()}
        onAnimationEnd={handleFrameAnimationEnd}
      >
        <img
          ref={imgRef}
          src={url}
          alt=""
          className="image-lightbox__img"
          draggable={false}
          onLoad={startOpening}
          onError={onClosed}
        />

        <div className="image-lightbox__bar image-lightbox__bar--top">
          <button
            type="button"
            className="image-lightbox__btn"
            onClick={() => { void handleCopy() }}
            aria-label={t('chat.imageCopyLink' as Parameters<typeof t>[0])}
            title={t((copied ? 'chat.imageLinkCopied' : 'chat.imageCopyLink') as Parameters<typeof t>[0])}
          >
            {copied ? <Check size={16} /> : <Link2 size={16} />}
          </button>
          <button
            type="button"
            className="image-lightbox__btn"
            onClick={() => { void handleDownload() }}
            aria-label={t('chat.imageDownload' as Parameters<typeof t>[0])}
            title={t('chat.imageDownload' as Parameters<typeof t>[0])}
          >
            <Download size={16} />
          </button>
          <button
            type="button"
            className="image-lightbox__btn image-lightbox__btn--close"
            onClick={requestClose}
            aria-label={t('chat.imageClose' as Parameters<typeof t>[0])}
            title={t('chat.imageClose' as Parameters<typeof t>[0])}
          >
            <X size={16} />
          </button>
        </div>

        {text && (
          <div className="image-lightbox__bar image-lightbox__bar--bottom">
            <p className="image-lightbox__caption" title={text}>{text}</p>
          </div>
        )}
      </div>
    </div>
  )
}
