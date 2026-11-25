// Utilidades de DOM compatibles con Shadow DOM. Dentro de un shadow root `event.target` llega retargeteado al host y
// `document.activeElement` devuelve el host, asi que los chequeos "clic fuera", `closest` y foco se resuelven aqui con
// `composedPath()` y el `activeElement` del root correcto. Un solo lugar: los componentes no repiten esta logica.
// Todo es estructural (sin tipos de DOM concretos) para poder probarlo con objetos simulados. Sin throw.

/** Clase de la raiz del widget (ver styles/reset.css). */
export const SCOPE_ROOT_CLASS = 'suportum-root'
const SCOPE_ROOT_SELECTOR = `.${SCOPE_ROOT_CLASS}`

interface NodeLike {
  parentNode?: unknown
  host?: unknown
  matches?: (selector: string) => boolean
  getRootNode?: () => unknown
  activeElement?: unknown
  shadowRoot?: unknown
}

interface EventLike {
  target?: unknown
  composedPath?: () => unknown[]
}

function asNode(value: unknown): NodeLike | null {
  return value !== null && typeof value === 'object' ? (value as NodeLike) : null
}

/** Padre siguiendo la frontera: parentNode y, en un shadow root, su host. */
function parentOf(node: unknown): unknown {
  const n = asNode(node)
  if (!n) return null
  return n.parentNode ?? n.host ?? null
}

/** Camino del evento, del objetivo hacia arriba. Usa composedPath() y, si no existe, recorre parentNode/host. */
export function eventPath(e: EventLike): unknown[] {
  if (typeof e.composedPath === 'function') {
    try {
      const path = e.composedPath()
      if (Array.isArray(path) && path.length > 0) return path
    } catch {
      // cae al recorrido manual
    }
  }
  const path: unknown[] = []
  let node: unknown = e.target ?? null
  // Tope defensivo contra ciclos en objetos simulados o DOM corrupto.
  for (let i = 0; node && i < 10000; i++) {
    path.push(node)
    node = parentOf(node)
  }
  return path
}

/** true si el nodo esta en el camino (el clic fue dentro de el). */
export function pathIncludes(path: readonly unknown[], node: unknown): boolean {
  return node != null && path.includes(node)
}

/** Primer elemento del camino que cumple el selector. Tolera nodos sin `matches` (document, shadow roots, window). */
export function pathFindMatch(path: readonly unknown[], selector: string): unknown {
  for (const node of path) {
    const n = asNode(node)
    if (!n || typeof n.matches !== 'function') continue
    try {
      if (n.matches(selector)) return node
    } catch {
      // selector invalido para ese nodo: se ignora
    }
  }
  return null
}

/** true si el evento ocurrio dentro de la raiz del widget. */
export function isInsideWidget(path: readonly unknown[], rootEl: unknown): boolean {
  return pathIncludes(path, rootEl)
}

/**
 * Raiz del widget (.suportum-root) mas cercana por encima de `el`, cruzando shadow roots. Dentro de un shadow sigue
 * siendo un nodo del shadow. null si `el` no esta dentro de un widget.
 */
export function getScopeRoot(el: unknown): unknown {
  let node: unknown = el ?? null
  for (let i = 0; node && i < 10000; i++) {
    const n = asNode(node)
    if (n && typeof n.matches === 'function') {
      try {
        if (n.matches(SCOPE_ROOT_SELECTOR)) return node
      } catch {
        // sigue subiendo
      }
    }
    node = parentOf(node)
  }
  return null
}

/**
 * Filtro para teclas escuchadas en `document`: solo reaccionan si el evento nace dentro del widget. Sin raiz conocida
 * (null) no filtra, que es el comportamiento previo.
 */
export function isEventFromScope(e: EventLike, rootEl: unknown): boolean {
  if (rootEl == null) return true
  return isInsideWidget(eventPath(e), rootEl)
}

/**
 * Elemento con foco visto desde `node`: usa el `activeElement` de su root (document o shadow root) y desciende por
 * shadow roots anidados. Sin nodo cae a `document`. null si no hay elemento con foco.
 */
export function activeElementOf(node?: unknown): unknown {
  let root: NodeLike | null = null
  const n = asNode(node)
  if (n && typeof n.getRootNode === 'function') {
    try { root = asNode(n.getRootNode()) } catch { root = null }
  }
  if (!root || !('activeElement' in root)) {
    root = typeof document !== 'undefined' ? (document as unknown as NodeLike) : null
  }
  let active: unknown = root?.activeElement ?? null
  for (let i = 0; i < 100; i++) {
    const inner = asNode(asNode(active)?.shadowRoot)?.activeElement
    if (!inner) break
    active = inner
  }
  return active
}

interface SelectionSource {
  getSelection?: () => { toString(): string } | null
}

/**
 * Texto seleccionado visto desde `root` (document o shadow root). Usa `root.getSelection()` si existe (Chrome lo expone
 * en shadow roots) y `window.getSelection()` como respaldo (Selection.toString() incluye el texto dentro de shadow
 * roots en los motores actuales). Devuelve '' si no hay seleccion.
 */
export function selectionTextOf(root?: unknown): string {
  const src = (root ?? null) as SelectionSource | null
  try {
    if (src && typeof src.getSelection === 'function') {
      const text = src.getSelection()?.toString()
      if (text) return text
    }
  } catch {
    // respaldo
  }
  try {
    if (typeof window !== 'undefined' && typeof window.getSelection === 'function') {
      return window.getSelection()?.toString() ?? ''
    }
  } catch {
    // sin seleccion legible
  }
  return ''
}

/** Root (document o shadow root) del nodo, o null si no se puede obtener. */
export function rootNodeOf(node: unknown): unknown {
  const n = asNode(node)
  if (!n || typeof n.getRootNode !== 'function') return null
  try { return n.getRootNode() } catch { return null }
}

interface EditableLike {
  tagName?: string
  isContentEditable?: boolean
}

/** true si el elemento acepta texto (INPUT, TEXTAREA o contenteditable). SELECT no cuenta: no se escribe en el. */
export function isEditableElement(el: unknown): boolean {
  if (el === null || typeof el !== 'object') return false
  const e = el as EditableLike
  return e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.isContentEditable === true
}

/**
 * Elemento con foco de la PAGINA anfitriona visto desde un nodo del widget: `document.activeElement`, salvo que sea el propio host del
 * shadow root del nodo (entonces el foco esta dentro del widget y no en la pagina). null si no hay elemento con foco o no es de la pagina.
 */
export function pageActiveElementOf(node?: unknown): unknown {
  const n = asNode(node) as (NodeLike & { ownerDocument?: { activeElement?: unknown } | null }) | null
  const doc = n?.ownerDocument ?? (typeof document !== 'undefined' ? (document as unknown as { activeElement?: unknown }) : null)
  const active = doc?.activeElement ?? null
  if (active === null) return null
  const host = asNode(rootNodeOf(node))?.host ?? null
  return active === host ? null : active
}
