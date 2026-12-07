// Estilos del boton cerrado del chat (f47): registro unico de ids, validacion y precedencia entre la eleccion personal de este
// dispositivo, el estilo por defecto del proyecto y el defecto. Funciones puras, sin React ni textos. Nunca lanzan.
//
// R5: la lista cerrada que acepta el servidor vive en el backend (`VALID_STYLES`, b38); aqui solo estan los ids y el orden de
// presentacion. Los estilos visuales (`styles/templates/chat-button-styles.css`) son constantes de presentacion del front.

/** Ids en el orden en que se muestran en el selector. `beacon` (el boton de siempre) va primero y es el defecto. */
export const BUTTON_STYLES = ['beacon', 'dot', 'outline', 'pill', 'neon', 'glass', 'hex', 'radar', 'bubble'] as const

export type ButtonStyle = (typeof BUTTON_STYLES)[number]

/** Estilo que se usa cuando nadie define otro: el boton de siempre. */
export const DEFAULT_BUTTON_STYLE: ButtonStyle = 'beacon'

/** Clave i18n del nombre de un estilo (`settings.buttonStyles.<id>`). */
export function buttonStyleLabelKey(id: ButtonStyle): string {
  return `settings.buttonStyles.${id}`
}

/** El valor es exactamente uno de los ids (sin normalizar). */
export function isButtonStyle(value: unknown): value is ButtonStyle {
  return typeof value === 'string' && (BUTTON_STYLES as readonly string[]).includes(value)
}

/** Estilo valido (texto recortado y en minusculas, exacto uno de los 9 ids) o null si no hay un valor util. */
export function parseButtonStyle(value: unknown): ButtonStyle | null {
  if (typeof value !== 'string') return null
  const text = value.trim().toLowerCase()
  return isButtonStyle(text) ? text : null
}

/** Como `parseButtonStyle`, pero un valor invalido o vacio da el estilo por defecto. */
export function normalizeButtonStyle(value: unknown): ButtonStyle {
  return parseButtonStyle(value) ?? DEFAULT_BUTTON_STYLE
}

/**
 * Estilo del boton: 1) eleccion personal de este dispositivo, 2) estilo del proyecto, 3) `beacon`. Los valores vacios, invalidos
 * o que no son texto cuentan como "no hay".
 */
export function resolveButtonStyle({ personal, project }: { personal?: unknown; project?: unknown }): ButtonStyle {
  return parseButtonStyle(personal) ?? parseButtonStyle(project) ?? DEFAULT_BUTTON_STYLE
}

/**
 * El boton puede mostrarse sin cambiar de estilo despues: hay eleccion personal (no depende de la red) o la marca ya resolvio (bien o
 * mal) o se agoto la espera.
 */
export function isStyleReady(hasPersonal: boolean, brandingReady: boolean): boolean {
  return hasPersonal || brandingReady
}

/** La tarjeta es la del estilo por defecto EFECTIVO: el del proyecto si el admin eligio uno, si no `DEFAULT_BUTTON_STYLE`. */
export function isDefaultButtonStyle(id: ButtonStyle, projectDefault: unknown): boolean {
  return id === (parseButtonStyle(projectDefault) ?? DEFAULT_BUTTON_STYLE)
}

/**
 * Clases del contenedor que activan un estilo nuevo. `beacon` no lleva ninguna: su HTML y sus clases son los de siempre (equivalencia
 * de f35). El resto suma `cbs` (base comun) y `cbs--<id>` (el estilo).
 */
export function chatButtonModifier(style: ButtonStyle): string {
  return style === 'beacon' ? '' : `cbs cbs--${style}`
}
