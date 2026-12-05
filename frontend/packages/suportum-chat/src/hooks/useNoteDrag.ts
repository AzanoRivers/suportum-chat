import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { edgeScrollDelta, indexAtPoint, isInside, slotOffsets, type Offset, type Rect } from '../lib/noteOrder'

/** Pulsacion larga que activa el arrastre en tactil cuando se toca la tarjeta (con el asa se arrastra de inmediato). */
export const LONG_PRESS_MS = 250
/** Distancia en px que hay que mover el puntero antes de que cuente como arrastre (raton y asa). */
export const DRAG_THRESHOLD_PX = 5
/** Si en tactil el dedo se mueve esto antes de la pulsacion larga, era un scroll y se cancela. */
const LONG_PRESS_SLOP_PX = 8

export interface DragView {
  /** Id de la nota que se arrastra. */
  id: string
  /** Desplazamiento de la tarjeta levantada respecto de su sitio original (sigue al puntero, tambien con autoscroll). */
  dx: number
  dy: number
  /** Desplazamiento de cada tarjeta (por indice original) hacia su nuevo hueco. */
  shifts: Offset[]
  /** Indice original de cada id, para buscar el desplazamiento de una tarjeta. */
  indexById: Record<string, number>
}

interface Session {
  pointerId: number
  id: string
  from: number
  pointerType: string
  viaHandle: boolean
  startX: number
  startY: number
  lastX: number
  lastY: number
  startContentX: number
  startContentY: number
  active: boolean
  rects: Rect[]
  timer: ReturnType<typeof setTimeout> | null
  raf: number | null
}

interface UseNoteDragArgs {
  /** Ids de las notas en el orden actual. */
  ids: string[]
  /** Contenedor con scroll que envuelve la cuadricula. */
  scrollRef: RefObject<HTMLElement | null>
  /** Elemento de cada tarjeta, por id (para medir sus rectangulos al empezar). */
  itemEls: RefObject<Map<string, HTMLElement>>
  onMove: (from: number, to: number) => void
  enabled: boolean
}

export interface NoteDragApi {
  drag: DragView | null
  /** Para el onPointerDown de la tarjeta. `viaHandle`: el toque empezo en el asa. */
  onCardPointerDown: (e: ReactPointerEvent<HTMLElement>, id: string, viaHandle: boolean) => void
  /** Devuelve true (una sola vez) si el clic que sigue es el final de un arrastre y debe ignorarse. */
  consumeDragClick: () => boolean
}

// Arrastre propio con Pointer Events (sin dependencias). Raton y asa: arrastre tras 5 px. Tactil sobre la tarjeta: pulsacion
// larga de 250 ms (si el dedo se mueve antes es un scroll y no se interfiere). Con el arrastre activo se captura el puntero, se
// bloquea el scroll tactil con un touchmove no pasivo, el contenedor se desplaza solo cerca de los bordes (rAF), Escape o
// soltar fuera cancelan, y soltar dentro llama a onMove una sola vez. La logica de posiciones vive en lib/noteOrder.
export function useNoteDrag({ ids, scrollRef, itemEls, onMove, enabled }: UseNoteDragArgs): NoteDragApi {
  const [drag, setDrag] = useState<DragView | null>(null)
  const sessionRef = useRef<Session | null>(null)
  const idsRef = useRef(ids)
  idsRef.current = ids
  const onMoveRef = useRef(onMove)
  onMoveRef.current = onMove
  const suppressClickRef = useRef(false)
  const cleanupRef = useRef<(() => void) | null>(null)

  const finish = useCallback(() => {
    const s = sessionRef.current
    if (s?.timer) clearTimeout(s.timer)
    if (s?.raf !== null && s?.raf !== undefined) cancelAnimationFrame(s.raf)
    sessionRef.current = null
    cleanupRef.current?.()
    cleanupRef.current = null
    setDrag(null)
  }, [])

  // Al desmontar se sueltan los listeners y el temporizador.
  useEffect(() => () => {
    const s = sessionRef.current
    if (s?.timer) clearTimeout(s.timer)
    if (s?.raf !== null && s?.raf !== undefined) cancelAnimationFrame(s.raf)
    cleanupRef.current?.()
  }, [])

  const onCardPointerDown = useCallback((e: ReactPointerEvent<HTMLElement>, id: string, viaHandle: boolean) => {
    if (!enabled || sessionRef.current) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const from = idsRef.current.indexOf(id)
    if (from < 0) return
    const card = e.currentTarget
    const session: Session = {
      pointerId: e.pointerId,
      id,
      from,
      pointerType: e.pointerType,
      viaHandle,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      startContentX: 0,
      startContentY: 0,
      active: false,
      rects: [],
      timer: null,
      raf: null,
    }
    sessionRef.current = session

    const contentPoint = (clientX: number, clientY: number): { x: number; y: number } => {
      const box = scrollRef.current
      if (!box) return { x: clientX, y: clientY }
      const r = box.getBoundingClientRect()
      return { x: clientX - r.left + box.scrollLeft, y: clientY - r.top + box.scrollTop }
    }

    // Rectangulos de todas las tarjetas en coordenadas del contenido (no cambian aunque el contenedor se desplace).
    const measure = (): Rect[] => {
      const box = scrollRef.current
      const boxRect = box?.getBoundingClientRect()
      return idsRef.current.map((noteId) => {
        const el = itemEls.current?.get(noteId)
        const r = el?.getBoundingClientRect()
        if (!r || !boxRect || !box) return { left: 0, top: 0, right: 0, bottom: 0 }
        return {
          left: r.left - boxRect.left + box.scrollLeft,
          top: r.top - boxRect.top + box.scrollTop,
          right: r.right - boxRect.left + box.scrollLeft,
          bottom: r.bottom - boxRect.top + box.scrollTop,
        }
      })
    }

    const update = () => {
      const s = sessionRef.current
      if (!s || !s.active) return
      const p = contentPoint(s.lastX, s.lastY)
      const over = Math.max(0, indexAtPoint(s.rects, p.x, p.y))
      setDrag({
        id: s.id,
        dx: p.x - s.startContentX,
        dy: p.y - s.startContentY,
        shifts: slotOffsets(s.rects, s.from, over),
        indexById: Object.fromEntries(idsRef.current.map((noteId, i) => [noteId, i])),
      })
    }

    const tick = () => {
      const s = sessionRef.current
      if (!s || !s.active) return
      const box = scrollRef.current
      if (box) {
        const r = box.getBoundingClientRect()
        const delta = edgeScrollDelta(s.lastY, r.top, r.bottom)
        if (delta !== 0) {
          box.scrollTop += delta
          update()
        }
      }
      s.raf = requestAnimationFrame(tick)
    }

    const activate = () => {
      const s = sessionRef.current
      if (!s || s.active) return
      s.active = true
      s.rects = measure()
      const p = contentPoint(s.startX, s.startY)
      s.startContentX = p.x
      s.startContentY = p.y
      try { card.setPointerCapture(s.pointerId) } catch { /* el puntero ya no existe */ }
      update()
      s.raf = requestAnimationFrame(tick)
    }

    const onMovePointer = (ev: PointerEvent) => {
      const s = sessionRef.current
      if (!s || ev.pointerId !== s.pointerId) return
      s.lastX = ev.clientX
      s.lastY = ev.clientY
      if (!s.active) {
        const dist = Math.hypot(ev.clientX - s.startX, ev.clientY - s.startY)
        const touchBody = s.pointerType === 'touch' && !s.viaHandle
        if (touchBody) {
          // Antes de la pulsacion larga, moverse es hacer scroll: se cancela sin interferir.
          if (dist > LONG_PRESS_SLOP_PX) finish()
        } else if (dist >= DRAG_THRESHOLD_PX) {
          activate()
        }
        return
      }
      update()
    }

    const onUp = (ev: PointerEvent) => {
      const s = sessionRef.current
      if (!s || ev.pointerId !== s.pointerId) return
      if (s.active) {
        suppressClickRef.current = true
        setTimeout(() => { suppressClickRef.current = false }, 0)
        const box = scrollRef.current
        const inside = box ? isInside(box.getBoundingClientRect(), ev.clientX, ev.clientY) : false
        if (inside) {
          const p = contentPoint(ev.clientX, ev.clientY)
          const over = Math.max(0, indexAtPoint(s.rects, p.x, p.y))
          if (over !== s.from) onMoveRef.current(s.from, over)
        }
      }
      finish()
    }

    const onCancel = (ev: PointerEvent) => {
      const s = sessionRef.current
      if (!s || ev.pointerId !== s.pointerId) return
      if (s.active) {
        suppressClickRef.current = true
        setTimeout(() => { suppressClickRef.current = false }, 0)
      }
      finish()
    }

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && sessionRef.current) {
        ev.preventDefault()
        ev.stopPropagation()
        if (sessionRef.current.active) {
          suppressClickRef.current = true
          setTimeout(() => { suppressClickRef.current = false }, 0)
        }
        finish()
      }
    }

    // Con el arrastre activo el scroll tactil se bloquea (touch-action solo esta en el asa).
    const onTouchMove = (ev: TouchEvent) => {
      if (sessionRef.current?.active && ev.cancelable) ev.preventDefault()
    }
    const onContextMenu = (ev: Event) => {
      if (sessionRef.current) ev.preventDefault()
    }

    window.addEventListener('pointermove', onMovePointer)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('touchmove', onTouchMove, { passive: false })
    window.addEventListener('contextmenu', onContextMenu)
    cleanupRef.current = () => {
      window.removeEventListener('pointermove', onMovePointer)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('contextmenu', onContextMenu)
    }

    // Tactil sobre el cuerpo de la tarjeta: pulsacion larga. El asa y el raton arrastran tras el umbral de 5 px.
    if (e.pointerType === 'touch' && !viaHandle) {
      session.timer = setTimeout(() => {
        if (session.timer) session.timer = null
        activate()
      }, LONG_PRESS_MS)
    }
  }, [enabled, finish, itemEls, scrollRef])

  const consumeDragClick = useCallback((): boolean => {
    if (!suppressClickRef.current) return false
    suppressClickRef.current = false
    return true
  }, [])

  return { drag, onCardPointerDown, consumeDragClick }
}
