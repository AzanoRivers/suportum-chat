// Decision y duracion de las chispas glitch al cambiar de idioma (AppLauncher). Puro, sin DOM ni React.
// El CSS (styles/organisms/lang-sparks.css) usa --lang-sparks-ms con el mismo valor.

/** Duracion de las chispas y del parpadeo (debe coincidir con --lang-sparks-ms del CSS). */
export const LANG_SPARKS_MS = 450
/** Margen sobre la animacion antes de quitar la clase de estado (quita will-change). */
export const LANG_SPARKS_MARGIN_MS = 50
/** Cantidad de chispas decorativas (los spans de AppLauncher y los :nth-child del CSS). */
export const LANG_SPARKS_COUNT = 5

/** Cuando limpiar el estado de chispas. */
export const langSparksCleanupMs = (): number => LANG_SPARKS_MS + LANG_SPARKS_MARGIN_MS

/** Solo se dispara si el idioma pedido existe y es distinto del activo. */
export const shouldFireLangSparks = (current: string, next: string): boolean =>
  next.length > 0 && next !== current
