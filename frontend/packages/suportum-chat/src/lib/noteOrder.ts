// Logica pura del reorden de notas por arrastre: mover un indice, ubicar el destino segun el puntero, desplazamientos de las
// demas tarjetas, autoscroll en los bordes y la cola de envio (un solo PUT en vuelo, se encola solo el ultimo estado).
// Sin DOM ni React: el hook useNoteDrag y el store la usan, y las pruebas la cubren con rectangulos y promesas simuladas.

export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface Offset {
  dx: number
  dy: number
}

/** Copia de `list` con el elemento de `from` movido a `to`. Indices fuera de rango se acotan; sin cambio devuelve la misma lista. */
export function moveIndex<T>(list: readonly T[], from: number, to: number): T[] {
  const n = list.length
  if (n === 0 || from < 0 || from >= n) return [...list]
  const target = Math.max(0, Math.min(n - 1, to))
  const copy = [...list]
  if (target === from) return copy
  const [item] = copy.splice(from, 1)
  copy.splice(target, 0, item)
  return copy
}

/** Indice del elemento cuyo rectangulo contiene el punto; si ninguno, el de centro mas cercano. Sin rectangulos: -1. */
export function indexAtPoint(rects: readonly Rect[], x: number, y: number): number {
  if (rects.length === 0) return -1
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return i
  }
  let best = 0
  let bestDist = Infinity
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]
    const cx = (r.left + r.right) / 2
    const cy = (r.top + r.bottom) / 2
    const dist = (cx - x) ** 2 + (cy - y) ** 2
    if (dist < bestDist) {
      bestDist = dist
      best = i
    }
  }
  return best
}

/** Posicion final de cada elemento (por su indice original) al mover `from` a `over`. */
export function finalIndexes(count: number, from: number, over: number): number[] {
  const order = moveIndex(Array.from({ length: count }, (_, i) => i), from, over)
  const result = new Array<number>(count).fill(0)
  order.forEach((original, position) => { result[original] = position })
  return result
}

/**
 * Desplazamiento de cada tarjeta hacia el hueco de su nueva posicion mientras se arrastra `from` sobre `over`. La tarjeta
 * arrastrada no se desplaza (sigue al puntero): su entrada es 0,0. Solo se usa `transform`, nunca top o left.
 */
export function slotOffsets(rects: readonly Rect[], from: number, over: number): Offset[] {
  const finals = finalIndexes(rects.length, from, over)
  return rects.map((rect, i) => {
    if (i === from) return { dx: 0, dy: 0 }
    const slot = rects[finals[i]]
    return { dx: slot.left - rect.left, dy: slot.top - rect.top }
  })
}

/**
 * Pixeles a desplazar el contenedor por frame cuando el puntero esta cerca de un borde (negativo arriba, positivo abajo).
 * Crece al acercarse al borde y llega a `maxSpeed` en el borde o mas alla.
 */
export function edgeScrollDelta(pointerY: number, top: number, bottom: number, edge = 48, maxSpeed = 18): number {
  if (bottom - top <= edge * 2) return 0
  if (pointerY < top + edge) return -Math.ceil(maxSpeed * Math.min(1, (top + edge - pointerY) / edge))
  if (pointerY > bottom - edge) return Math.ceil(maxSpeed * Math.min(1, (pointerY - (bottom - edge)) / edge))
  return 0
}

/** El punto esta dentro del rectangulo (soltar fuera cancela el arrastre). */
export function isInside(rect: Rect, x: number, y: number): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
}

/** Ordena `items` segun `ids`; los que no estan en `ids` van al final en su orden. Un id repetido o desconocido se ignora. */
export function applyOrder<T extends { id: string }>(items: readonly T[], ids: readonly string[]): T[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  const used = new Set<string>()
  const result: T[] = []
  for (const id of ids) {
    const item = byId.get(id)
    if (item && !used.has(id)) {
      result.push(item)
      used.add(id)
    }
  }
  for (const item of items) if (!used.has(item.id)) result.push(item)
  return result
}

export type OrderSendResult = { ok: true } | { ok: false; code: string }

export interface OrderQueue {
  /** Pide enviar este orden: si hay un envio en vuelo se encola (solo el ultimo estado). Devuelve cuando todo termino. */
  push: (ids: string[]) => Promise<void>
  /** Hay un envio en vuelo (o encolado). */
  isBusy: () => boolean
}

/**
 * Cola de envio del orden: un solo envio en vuelo. Si se reordena de nuevo mientras viaja, se guarda el ultimo estado y se
 * envia al terminar el actual (los intermedios se descartan). Ante un fallo se descarta lo encolado y se avisa una sola vez.
 * `send` no debe lanzar (devuelve un resultado); si lo hiciera se trata como fallo.
 */
export function createOrderQueue(
  send: (ids: string[]) => Promise<OrderSendResult>,
  onFailure: (code: string) => void,
  onBusyChange?: (busy: boolean) => void,
): OrderQueue {
  let busy = false
  let pending: string[] | null = null

  const setBusy = (value: boolean) => {
    if (busy === value) return
    busy = value
    onBusyChange?.(value)
  }

  const run = async (first: string[]): Promise<void> => {
    setBusy(true)
    let current = first
    for (;;) {
      let result: OrderSendResult
      try {
        result = await send(current)
      } catch {
        result = { ok: false, code: 'INTERNAL_ERROR' }
      }
      if (!result.ok) {
        pending = null
        setBusy(false)
        onFailure(result.code)
        return
      }
      if (pending) {
        current = pending
        pending = null
        continue
      }
      setBusy(false)
      return
    }
  }

  return {
    push: (ids) => {
      if (busy) {
        pending = ids
        return Promise.resolve()
      }
      return run(ids)
    },
    isBusy: () => busy,
  }
}
