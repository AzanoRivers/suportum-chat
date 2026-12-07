// Resolucion de la URL del logo del proyecto. El backend guarda `settings.logo_url` como ruta RELATIVA al servidor del chat
// (`/uploads/<proyecto>/branding/logo-<uuid>.webp`). Usada tal cual como `src` de un <img>, el navegador la resolveria contra el
// sitio donde esta incrustado el widget y la imagen saldria rota. Esta funcion unica la antepone la base del API.
// Logica pura, sin React. Nunca lanza.

/**
 * Devuelve la URL lista para un `src`, o null si no hay logo o el valor no es seguro de mostrar.
 *
 * - null, vacio o no texto: null.
 * - Ruta que empieza con `/` (una sola barra): se antepone la base del API (sin barra final sobrante ni doble barra). Con `apiUrl`
 *   vacio queda la ruta tal cual (mismo origen, como se usa cuando el widget y el API comparten sitio).
 * - `//host/...` y `/\host/...` (el navegador los lee como otro host): null.
 * - URL absoluta `http://` o `https://`: se deja igual.
 * - `blob:` (vista previa local de un archivo recien elegido): se deja igual.
 * - Cualquier otra cosa (`javascript:`, `data:`, texto suelto): null.
 */
export function resolveLogoUrl(apiUrl: unknown, path: unknown): string | null {
  if (typeof path !== 'string') return null
  const value = path.trim()
  if (!value) return null
  if (value.startsWith('/')) {
    if (value.startsWith('//') || value.startsWith('/\\')) return null
    const base = typeof apiUrl === 'string' ? apiUrl.trim().replace(/\/+$/, '') : ''
    return `${base}${value}`
  }
  if (/^https?:\/\//i.test(value)) return value
  if (/^blob:/i.test(value)) return value
  return null
}
