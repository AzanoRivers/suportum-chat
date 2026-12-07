// Entrega de un archivo ya descargado (Blob) al usuario, sin tocar la pagina anfitriona (f19): el enlace temporal vive dentro
// del shadow root del widget (o de su raiz si no hay shadow), nunca en document.head ni document.body, y se retira al terminar.
// Mismo patron de descarga que ImageLightbox (blob + URL.createObjectURL). Todo es estructural y con el entorno inyectable para
// probarlo sin navegador. Sin throw: devuelve false si no pudo.

/** Cuanto se espera antes de revocar la URL del blob (el navegador ya tomo el archivo; revocar al instante puede cancelarlo). */
export const REVOKE_DELAY_MS = 1000

interface LinkLike {
  href: string
  download: string
  hidden: boolean | string
  click: () => void
  remove: () => void
}

/** Donde se cuelga el enlace temporal: un shadow root o un elemento del widget. */
export interface DownloadHost {
  appendChild: (node: never) => unknown
}

export interface DownloadEnv {
  createObjectURL: (blob: Blob) => string
  revokeObjectURL: (url: string) => void
  createLink: () => LinkLike
  schedule: (task: () => void, ms: number) => unknown
}

function defaultEnv(): DownloadEnv {
  return {
    createObjectURL: (blob) => URL.createObjectURL(blob),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    createLink: () => document.createElement('a'),
    schedule: (task, ms) => setTimeout(task, ms),
  }
}

/**
 * Descarga `blob` como `fileName`. El enlace se agrega a `host`, se pulsa y se retira; la URL temporal se revoca despues de
 * `REVOKE_DELAY_MS`. Sin `host` no hay donde colgar el enlace sin tocar la pagina: no descarga y devuelve false.
 */
export function saveBlobFile(blob: Blob, fileName: string, host: DownloadHost | null, env: DownloadEnv = defaultEnv()): boolean {
  if (host === null) return false
  let url: string | null = null
  let link: LinkLike | null = null
  try {
    url = env.createObjectURL(blob)
    link = env.createLink()
    link.href = url
    link.download = fileName
    link.hidden = true
    host.appendChild(link as never)
    link.click()
    link.remove()
    const done = url
    env.schedule(() => env.revokeObjectURL(done), REVOKE_DELAY_MS)
    return true
  } catch {
    // Sin forma de descargar (entorno sin URL.createObjectURL, enlace bloqueado): se libera lo creado y se avisa con false.
    link?.remove()
    if (url !== null) env.revokeObjectURL(url)
    return false
  }
}

interface OpenerLike {
  getRootNode?: () => unknown
  parentElement?: unknown
}

/**
 * Donde colgar el enlace temporal a partir del boton que pidio la exportacion: su shadow root (el del widget) y, si el widget
 * no usa shadow, el elemento que lo contiene. Nunca `document`. null si no hay nada dentro del widget.
 */
export function downloadHostOf(opener: unknown): DownloadHost | null {
  if (opener === null || typeof opener !== 'object') return null
  const node = opener as OpenerLike
  let root: unknown = null
  try {
    root = typeof node.getRootNode === 'function' ? node.getRootNode() : null
  } catch {
    root = null
  }
  const isShadow = root !== null && typeof root === 'object' && 'host' in (root as object) && typeof (root as DownloadHost).appendChild === 'function'
  if (isShadow) return root as DownloadHost
  const parent = node.parentElement
  return parent !== null && typeof parent === 'object' && typeof (parent as DownloadHost).appendChild === 'function'
    ? (parent as DownloadHost)
    : null
}
