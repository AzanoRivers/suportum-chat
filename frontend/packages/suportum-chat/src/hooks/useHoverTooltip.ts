import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useScopeRoot } from '../atoms/ScopeRootContext'
import { getScopeRoot, isEventFromScope } from '../lib/domScope'
import { addScopedListener } from '../lib/scopeEvents'
import {
  TOOLTIP_DELAY_MS, TOOLTIP_FADE_MS, TOOLTIP_ID, computeTooltipPosition, estimateTooltipHeight, getLastTooltipClosedAt,
  isHoverCapable, markTooltipClosed, shouldScheduleTooltip, tooltipDelayFor, type TooltipContent, type TooltipPosition,
  type TooltipSource,
} from '../lib/tooltip'

export interface TooltipView extends TooltipPosition {
  id: string
  title: string
  suffix?: string
  text: string
  color?: string
  phase: 'visible' | 'leaving'
}

interface Options {
  /** Contenedor cuyos limites acotan la burbuja (el home del widget). */
  containerRef: RefObject<HTMLElement | null>
  /** true mientras no debe mostrarse (por ejemplo durante la entrada glitch). */
  disabled?: boolean
  delayMs?: number
}

function isFocusVisible(el: Element): boolean {
  try { return el.matches(':focus-visible') } catch { return false }
}

/**
 * Tooltip de hover sostenido para un conjunto de botones; solo hay uno visible a la vez y un unico timer.
 * Los listeners de Escape y scroll solo existen mientras hay un tooltip programado o visible.
 * Cursor: solo con hover real (matchMedia). Teclado (:focus-visible): en cualquier dispositivo, tras el mismo retraso.
 */
export function useHoverTooltip({ containerRef, disabled = false, delayMs = TOOLTIP_DELAY_MS }: Options) {
  const scope = useScopeRoot()
  const [tip, setTip] = useState<TooltipView | null>(null)
  const tipRef = useRef<TooltipView | null>(null)
  const showTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const detachRef = useRef<(() => void) | null>(null)
  const disabledRef = useRef(disabled)
  disabledRef.current = disabled

  const commit = useCallback((next: TooltipView | null) => {
    tipRef.current = next
    setTip(next)
  }, [])

  const dismiss = useCallback(() => {
    if (showTimer.current !== null) { clearTimeout(showTimer.current); showTimer.current = null }
    detachRef.current?.()
    detachRef.current = null
    const cur = tipRef.current
    if (cur && cur.phase === 'visible') {
      markTooltipClosed(Date.now())
      commit({ ...cur, phase: 'leaving' })
      if (fadeTimer.current !== null) clearTimeout(fadeTimer.current)
      fadeTimer.current = setTimeout(() => { fadeTimer.current = null; commit(null) }, TOOLTIP_FADE_MS)
    }
  }, [commit])

  const attach = useCallback(() => {
    if (detachRef.current) return
    const container = containerRef.current
    // Solo un Escape con el foco dentro del widget; el de la pagina anfitriona no lo toca.
    const scopeRoot = getScopeRoot(container)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && isEventFromScope(e, scopeRoot)) dismiss() }
    const offKey = addScopedListener(scope, 'keydown', onKey)
    // El scroll no burbujea: captura en el contenedor para atrapar el de la grilla de iconos
    container?.addEventListener('scroll', dismiss, true)
    detachRef.current = () => {
      offKey()
      container?.removeEventListener('scroll', dismiss, true)
    }
  }, [containerRef, dismiss, scope])

  const start = useCallback((id: string, content: TooltipContent, el: HTMLElement) => {
    if (showTimer.current !== null) clearTimeout(showTimer.current)
    const delay = tooltipDelayFor(Date.now(), getLastTooltipClosedAt(), delayMs)
    attach()
    showTimer.current = setTimeout(() => {
      showTimer.current = null
      const container = containerRef.current
      if (disabledRef.current || !container || !el.isConnected) { dismiss(); return }
      // Unica lectura de geometria: ancla y limites juntos al mostrar
      const a = el.getBoundingClientRect()
      const b = container.getBoundingClientRect()
      if (fadeTimer.current !== null) { clearTimeout(fadeTimer.current); fadeTimer.current = null }
      // Altura estimada por texto: evita renderizar invisible y un segundo layout
      const pos = computeTooltipPosition(a, b, { height: estimateTooltipHeight(content) })
      commit({ ...pos, id, title: content.title, suffix: content.suffix, text: content.text, color: content.color, phase: 'visible' })
    }, delay)
  }, [attach, commit, containerRef, delayMs, dismiss])

  // Se deshabilita (entrada glitch): cancelar lo programado y lo visible
  useEffect(() => { if (disabled) dismiss() }, [disabled, dismiss])

  // Desmontaje: sin timers ni listeners residuales
  useEffect(() => () => {
    if (showTimer.current !== null) clearTimeout(showTimer.current)
    if (fadeTimer.current !== null) clearTimeout(fadeTimer.current)
    detachRef.current?.()
    detachRef.current = null
  }, [])

  const bind = useCallback((id: string, content: TooltipContent | null) => {
    const trigger = (source: TooltipSource, el: HTMLElement, pointerType?: string) => {
      const ok = shouldScheduleTooltip({
        content,
        disabled: disabledRef.current,
        source,
        pointerType,
        hoverCapable: source === 'pointer' ? isHoverCapable() : false,
        focusVisible: source === 'focus' ? isFocusVisible(el) : false,
      })
      if (ok && content) start(id, content, el)
    }
    return {
      onPointerEnter: (e: React.PointerEvent<HTMLElement>) => trigger('pointer', e.currentTarget, e.pointerType),
      onPointerLeave: (e: React.PointerEvent<HTMLElement>) => { if (e.pointerType === 'mouse') dismiss() },
      onFocus: (e: React.FocusEvent<HTMLElement>) => trigger('focus', e.currentTarget),
      onBlur: () => dismiss(),
      onClickCapture: () => dismiss(),
      'aria-describedby': tip && tip.phase === 'visible' && tip.id === id ? TOOLTIP_ID : undefined,
    }
  }, [dismiss, start, tip])

  return { tip, bind, dismiss }
}
