// Escucha de eventos del propio widget compatible con el escudo del host (feature 19, ronda de revision, M3).
//
// El host (`suportum-chat-host`) detiene en burbuja los eventos de teclado, texto, portapapeles, puntero y foco para que el JavaScript
// del sitio no los intercepte (ver `lib/hostGuard.ts`). Un manejador del widget que escuchara en `document` en burbuja dejaria de
// recibir los eventos que nacen DENTRO del widget. Por eso el widget escucha en dos sitios:
//
//   - el SHADOW ROOT: recibe los eventos que nacen dentro del widget (corre antes que el host en la burbuja y antes de que se detengan);
//   - el DOCUMENT, solo cuando `page: true`: recibe los eventos de la PAGINA (un clic fuera del widget debe cerrar sus menus).
//     Los eventos del widget ya no llegan alli (los detuvo el host), asi que no se duplican.
//
// Sin shadow root (modo de respaldo o fuera de `SuportumChat`) se escucha solo en `document`, como antes, y cada manejador sigue
// filtrando con `isEventFromScope`/`pathIncludes`. Un manejador del sitio en CAPTURA sobre `window`/`document` corre antes que todo
// esto y puede impedir la entrega (limite documentado). Estructural y sin `throw`: se prueba con objetos simulados.

type Listener = (e: Event) => void

/** Subconjunto estructural de `EventTarget` (lo cumplen `document` y `ShadowRoot`; en pruebas, objetos simulados). */
export interface ListenTargetLike {
  addEventListener(type: string, listener: Listener, options?: boolean | AddEventListenerOptions): void
  removeEventListener(type: string, listener: Listener, options?: boolean | EventListenerOptions): void
}

export interface ScopedListenOptions {
  /** true: escucha tambien en `document` (eventos de la pagina, por ejemplo un clic fuera). false: solo dentro del widget. */
  page?: boolean
  /** Opciones de `addEventListener` (por ejemplo `{ passive: true }`). */
  options?: { capture?: boolean; passive?: boolean }
  /** `document` a usar (por defecto el global). Util en pruebas. */
  doc?: ListenTargetLike | null
}

function defaultDocument(): ListenTargetLike | null {
  return typeof document !== 'undefined' ? (document as unknown as ListenTargetLike) : null
}

/**
 * Registra `handler` para `type` segun las reglas de arriba y devuelve la funcion que retira todo. Si el mismo evento llegara a los
 * dos sitios (un tipo que el host no detiene) el manejador se llama una sola vez por evento.
 */
export function addScopedListener<E extends object>(
  scopeRoot: ListenTargetLike | null | undefined,
  type: string,
  handler: (e: E) => void,
  opts: ScopedListenOptions = {},
): () => void {
  const doc = opts.doc === undefined ? defaultDocument() : opts.doc
  const seen = new WeakSet<object>()
  const wrapped = (e: E): void => {
    if (seen.has(e)) return
    seen.add(e)
    handler(e)
  }
  const targets: ListenTargetLike[] = []
  if (scopeRoot) targets.push(scopeRoot)
  // Sin shadow root todo llega por `document`; con shadow root solo se escucha ahi si se piden los eventos de la pagina.
  if (doc && (opts.page || !scopeRoot)) targets.push(doc)
  const added: ListenTargetLike[] = []
  for (const t of targets) {
    try {
      t.addEventListener(type, wrapped as unknown as Listener, opts.options)
      added.push(t)
    } catch {
      // un destino que no admite el listener se omite
    }
  }
  return () => {
    for (const t of added) {
      try { t.removeEventListener(type, wrapped as unknown as Listener, opts.options?.capture ? { capture: true } : undefined) } catch { /* ya retirado */ }
    }
    added.length = 0
  }
}
