import { createElement, useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { SHADOW_HOST_TAG, ensureShadowRoot, protectHost, shieldHostEvents } from '../lib/hostGuard'
import { applyCounterZoom } from '../lib/hostZoom'
import { demoteFromTopLayer, promoteToTopLayer, reassertTopLayer } from '../lib/topLayer'
import { ScopeRootContext } from './ScopeRootContext'
import { TopLayerContext } from './TopLayerContext'

interface ShadowHostProps {
  /** CSS completo del widget, ya compilado (string). Se renderiza como `<style>`, primer hijo del shadow root. */
  css: string
  children: ReactNode
}

/**
 * Monta a sus hijos dentro de un Shadow DOM (`mode: 'open'`) con su CSS adentro.
 *
 * - SSR: el servidor emite solo el host VACIO (sin `window` ni `document`); el shadow se crea en el cliente tras montar.
 * - Se usa `createPortal` al shadow root (no un segundo `createRoot`): los contextos de React del integrador que envuelven
 *   al widget se conservan, y los eventos de React funcionan dentro del shadow.
 * - Si el navegador no puede crear el shadow root, el contenido se renderiza en el propio host (sin aislamiento, pero
 *   funcional) en lugar de desaparecer.
 * - Capa superior: si el navegador tiene la Popover API, el host se promueve a la capa superior (`popover="manual"`). Si no la
 *   tiene o falla, queda el `z-index` maximo del widget. `TopLayerContext` expone `reassert` para volver a ponerlo encima.
 * - Escudo de eventos: el host detiene en burbuja los eventos que un manejador global del sitio podria interceptar (`HOST_STOPPED_EVENTS`).
 */
export function ShadowHost({ css, children }: ShadowHostProps) {
  const hostRef = useRef<HTMLElement | null>(null)
  const [root, setRoot] = useState<ShadowRoot | null>(null)
  const [fallback, setFallback] = useState(false)

  // Seguro en SSR (solo corre en el cliente), en StrictMode (idempotente) y al re-montar el host (el efecto vuelve a mostrarlo).
  useLayoutEffect(() => {
    const el = hostRef.current
    if (!el) return
    protectHost(el)
    applyCounterZoom(el)
    promoteToTopLayer(el)
    const onResize = () => applyCounterZoom(el)
    window.addEventListener('resize', onResize)
    const shadow = ensureShadowRoot(el)
    // Escudo de eventos (ver lib/hostGuard.ts): solo con shadow root. En el modo de respaldo React escucha en un ancestro del host
    // y detener alli romperia los eventos del propio widget.
    const unshield = shadow ? shieldHostEvents(el) : null
    if (shadow) setRoot(shadow)
    else setFallback(true)
    return () => {
      window.removeEventListener('resize', onResize)
      unshield?.()
      demoteFromTopLayer(el)
      setRoot(null)
    }
  }, [])

  const reassert = useCallback(() => {
    const el = hostRef.current
    if (!el) return
    // Al abrir el widget tambien se recalcula el contrazoom: el sitio pudo cambiar su `zoom` despues del montaje.
    applyCounterZoom(el)
    reassertTopLayer(el)
  }, [])

  const content = (
    <TopLayerContext.Provider value={reassert}>
      <ScopeRootContext.Provider value={root}>
        <style data-suportum-style="">{css}</style>
        {children}
      </ScopeRootContext.Provider>
    </TopLayerContext.Provider>
  )

  return createElement(SHADOW_HOST_TAG, { ref: hostRef }, root ? createPortal(content, root) : fallback ? content : null)
}
