// Proteccion del elemento host del widget (feature 19). Sin React y sin tipos DOM concretos: todo es estructural para poder
// probarlo con objetos simulados (`tests/shadowHost.test.mts`). `atoms/ShadowHost.tsx` solo orquesta estas piezas.
// Sin `throw`: cada funcion devuelve un resultado controlado.

/** Nombre del elemento host. Lleva guion (valido para un elemento desconocido) y NO se registra como custom element. */
export const SHADOW_HOST_TAG = 'suportum-chat-host'

/**
 * Estilos inline del host, con prioridad `important`. Un `style={{}}` de React no puede fijar `!important`, y es el unico
 * modo de proteger el host frente a reglas `!important` del sitio (`* { all: unset !important }`, `display: none !important`).
 * Por eso se aplican con `el.style.setProperty(prop, value, 'important')` desde un efecto (excepcion explicita a la regla de
 * "cero estilos inline"). `all: initial` va primero: los demas, declarados despues, lo sobreescriben.
 *
 * El host no puede crear contexto de apilamiento ni recortar: el widget es `position: fixed` y vive dentro del shadow.
 *
 * Con la Popover API el host pasa a la capa superior (ver `lib/topLayer.ts`) y el user agent le aplica su hoja `[popover]`
 * (`position: fixed`, `inset: 0`, `margin: auto`, `border`, `padding`, `background: Canvas`, `overflow: auto`, `width` y `height`
 * `fit-content`). `all: initial` con `!important` inline ya lo anula; los valores explicitos de abajo dejan al host en 0 x 0, sin
 * borde ni fondo, aunque un navegador resuelva `all` de otro modo.
 *
 * Un estilo inline no alcanza a los pseudo-elementos: el `::backdrop` del host (la capa superior lo crea) se neutraliza con la
 * regla `:host::backdrop` de `styles/reset.css`, que gana a la pagina porque un `!important` del arbol interno vence al del externo.
 */
export const HOST_PROTECTED_STYLES: ReadonlyArray<readonly [string, string]> = [
  ['all', 'initial'],
  ['display', 'block'],
  ['position', 'static'],
  ['width', '0'],
  ['height', '0'],
  ['overflow', 'visible'],
  ['inset', 'auto'],
  ['margin', '0'],
  ['padding', '0'],
  ['border', '0'],
  ['background', 'transparent'],
  ['max-width', 'none'],
  ['max-height', 'none'],
  ['contain', 'none'],
  ['isolation', 'auto'],
  // `all` no alcanza a `direction` ni `unicode-bidi`: sin esto el host heredaria el `direction: rtl` de la pagina y lo pasaria a lo que cuelga del shadow root fuera de `.suportum-root`.
  ['direction', 'ltr'],
  ['unicode-bidi', 'normal'],
]

interface StyledLike {
  style: { setProperty(prop: string, value: string, priority?: string): void }
}

/** Aplica el estilo protegido a un elemento. Devuelve false si el elemento no admite estilos (no lanza). */
export function protectHost(el: StyledLike): boolean {
  try {
    for (const [prop, value] of HOST_PROTECTED_STYLES) el.style.setProperty(prop, value, 'important')
    return true
  } catch {
    return false
  }
}

interface ShadowCapable<R> {
  shadowRoot?: R | null
  attachShadow?: (init: { mode: 'open' }) => R
}

/** Obtiene (o crea) el shadow root de forma idempotente: StrictMode ejecuta el efecto dos veces y `attachShadow` lanza la segunda. */
export function ensureShadowRoot<R>(el: ShadowCapable<R>): R | null {
  try {
    if (el.shadowRoot) return el.shadowRoot
    if (typeof el.attachShadow !== 'function') return null
    return el.attachShadow({ mode: 'open' })
  } catch {
    return null
  }
}

/**
 * Eventos que el host DETIENE en fase de burbuja (`stopPropagation`). Un manejador del sitio que escuche en `document`/`window`/un
 * ancestro (burbuja) y haga `preventDefault`, robe el foco o dispare atajos recibe, por el reencuadre del Shadow DOM, `target` =
 * el host: no distingue que se escribe en el widget. El listener va en el ELEMENTO HOST: corre despues de todos los manejadores
 * internos del shadow y de React (que escucha en el shadow root del portal), asi que no les quita nada. Decision evento por evento
 * (con la evidencia medida en Chrome) en el spec, "Ronda de revision". Un manejador del sitio en fase de CAPTURA sobre
 * `window`/`document` corre antes que cualquier cosa del widget y NO se puede neutralizar (residuo documentado).
 */
export const HOST_STOPPED_EVENTS: readonly string[] = [
  // Teclado y entrada de texto: el `preventDefault` del sitio rompe lo que se teclea y sus atajos se dispararian al escribir.
  'keydown', 'keyup', 'keypress', 'beforeinput', 'input', 'compositionstart', 'compositionupdate', 'compositionend',
  // Portapapeles y menu contextual: el sitio puede bloquear pegar, copiar, cortar y el menu nativo del campo.
  'paste', 'copy', 'cut', 'contextmenu',
  // Pulsacion del raton y del puntero: su accion por defecto es enfocar y empezar la seleccion (un `preventDefault` en
  // burbuja sobre `mousedown` O `pointerdown` impide enfocar un campo del widget y seleccionar texto).
  'mousedown', 'pointerdown',
  // Clic: su accion por defecto (enviar un formulario, marcar una casilla, seguir un enlace) la cancela un `preventDefault` del sitio
  // en burbuja (medido: la casilla no se marca, el formulario no se envia y el enlace no navega). `auxclick` es el clic medio.
  'click', 'dblclick', 'auxclick',
  // Desplazamiento: un `wheel`/`touchmove` no pasivo del sitio (scroll-jacking, bloqueo de rebote en iOS) bloquea el scroll interno.
  'wheel', 'touchstart', 'touchmove', 'touchend',
  // Foco: un `focusin` del sitio que enfoca su buscador o hace `blur()` (trampas de foco) arrebata el foco al widget.
  'focusin', 'focusout',
]

/**
 * Eventos que el host DEJA PASAR a proposito (documentados con su motivo en el spec): `mouseup`, `pointerup`, `pointermove` y
 * `mousemove` no tienen una accion por defecto que el sitio pueda cancelar y que afecte al widget; los usa la analitica del sitio y
 * sus cierres de menus (junto con `click` en captura, que el host no puede ni debe detener); `selectstart`, `submit` y `change` no
 * son `composed` (no cruzan la frontera del shadow root, medido); `dragstart` solo afecta al arrastre de texto o imagenes del widget.
 */
export const HOST_PASSED_EVENTS: readonly string[] = [
  'mouseup', 'pointerup', 'pointermove', 'mousemove', 'selectstart', 'dragstart', 'submit', 'change',
]

interface EventTargetLike {
  addEventListener(type: string, listener: (e: { stopPropagation(): void }) => void, options?: { passive?: boolean; capture?: boolean }): void
  removeEventListener(type: string, listener: (e: { stopPropagation(): void }) => void, options?: { capture?: boolean }): void
}

/**
 * Instala en el host los listeners que detienen `types` (burbuja, pasivos: nunca hacen `preventDefault`). Devuelve la funcion que
 * los retira. Solo debe instalarse cuando el contenido vive en un shadow root: en el modo de respaldo (sin shadow) React escucha en
 * un ancestro del host y detener alli rompe los eventos del propio widget.
 */
export function shieldHostEvents(host: EventTargetLike, types: readonly string[] = HOST_STOPPED_EVENTS): () => void {
  const stop = (e: { stopPropagation(): void }) => { e.stopPropagation() }
  const added: string[] = []
  try {
    for (const type of types) {
      host.addEventListener(type, stop, { passive: true })
      added.push(type)
    }
  } catch {
    // un host sin addEventListener no protege, pero tampoco rompe el montaje
  }
  return () => {
    for (const type of added) {
      try { host.removeEventListener(type, stop) } catch { /* ya retirado */ }
    }
    added.length = 0
  }
}
