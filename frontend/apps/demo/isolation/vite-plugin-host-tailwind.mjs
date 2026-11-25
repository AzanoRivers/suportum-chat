// Plugin de Vite de la pagina `host-tailwind.html` (feature 19 fase 4): genera el CSS de un host que usa Tailwind v4 REAL (preflight,
// theme y utilidades) a partir de `host-tailwind.src.css`, con el MISMO `@tailwindcss/postcss` que usa el paquete. El resultado se
// sirve como `host-tailwind.css` (archivo virtual: no existe en disco ni se versiona). Sin CDN ni red: todo local.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(here, 'host-tailwind.src.css')
const OUT = resolve(here, 'host-tailwind.css')
// Vite normaliza los ids a barras `/` (tambien en Windows): se compara y se devuelve esa forma.
const OUT_ID = OUT.replaceAll('\\', '/')
const sameFile = (id) => id.split('?')[0].replaceAll('\\', '/') === OUT_ID
const pkgRequire = createRequire(resolve(here, '..', '..', '..', 'packages', 'suportum-chat', 'package.json'))

export default function hostTailwind() {
  return {
    name: 'suportum-isolation-host-tailwind',
    enforce: 'pre',
    resolveId(source) {
      // Import desde el HTML (build) o peticion directa de la URL (dev): en ambos casos es el mismo archivo virtual.
      if (!source.endsWith('host-tailwind.css')) return null
      return OUT_ID
    },
    async load(id) {
      if (!sameFile(id)) return null
      try {
        const postcss = pkgRequire('postcss')
        const tailwind = pkgRequire('@tailwindcss/postcss')
        const result = await postcss([tailwind({ optimize: false, base: here })]).process(readFileSync(SRC, 'utf8'), { from: SRC, to: OUT, map: false })
        this.addWatchFile(SRC)
        this.addWatchFile(resolve(here, 'host-tailwind.html'))
        return result.css
      } catch (e) {
        this.error(`host-tailwind.css: ${e && e.message ? e.message : String(e)}`)
        return null
      }
    },
  }
}
