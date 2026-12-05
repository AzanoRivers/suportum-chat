// Plugin de Vite para el dev (y el build) de la demo (feature 19 fase 2).
//
// La demo resuelve `suportum-chat` por alias a `src/index.ts`, asi que Vite veria `import css from '...tailwind.css?inline'`
// y lo procesaria con SU postcss (el de la demo, que no tiene prefijado ni rem-to-px). Este plugin intercepta ese import y
// compila el CSS con la MISMA funcion y la MISMA cadena que el build del paquete (`compile-widget-css.cjs`): el CSS que se ve
// en desarrollo es byte a byte el que se publica.
//
// HMR: el modulo virtual no se auto-acepta, asi que la actualizacion sube a su importador (`lib/widgetCss.ts`, luego
// `FloatingWidget.tsx`, que es frontera de React Fast Refresh). Al cambiar cualquier archivo de `src/` del paquete (un .css
// o un .ts/.tsx, porque Tailwind escanea las clases usadas) se invalida el modulo virtual y se lo incluye en la
// actualizacion: el `<style>` del shadow se actualiza sin recarga completa. Verificacion real en navegador: `pnpm hmr:check`.
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { compileWidgetCss } = require('./compile-widget-css.cjs')

const PREFIX = '\0suportum-widget-css:'
const SUFFIX = '?inline'
// Todas las rutas se comparan y se usan en el id con barras `/`. Vite entrega `options.file` (hotUpdate) e `importer` con `/` incluso en
// Windows, pero `path.resolve` devuelve barras invertidas: comparar sin normalizar hacia que `hotUpdate` saliera siempre sin invalidar nada (causa
// raiz del HMR roto en Windows) y partia el modulo virtual en dos ids (uno con barras invertidas y otro con `/`).
const slash = (p) => p.replace(/\\/g, '/')
const PKG_SRC = slash(resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src')) + '/'
// En Windows el sistema de archivos no distingue mayusculas y Vite/Node pueden entregar la letra de unidad en distinto caso
// (`C:/` vs `c:/`): solo para COMPARAR se baja todo a minusculas. Los ids conservan el caso original.
const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
const PKG_SRC_KEY = fold(PKG_SRC)
/** true si `file` (ya con barras `/`) esta dentro de `src/` del paquete, sin distinguir mayusculas en Windows. */
export function isInPackageSrc(file) {
  return fold(file).startsWith(PKG_SRC_KEY)
}
// El id virtual NO puede terminar en `.css`: los plugins CSS de Vite lo tratarian como una hoja y procesarian el JS que devolvemos.
const ID_SUFFIX = '.js'
const SOURCE_EXT = /\.(css|tsx?)$/

export default function suportumWidgetCss(opts = {}) {
  /** ids virtuales cargados (para invalidarlos al editar el paquete). */
  const loaded = new Set()
  return {
    name: 'suportum-widget-css',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!source.endsWith('.css' + SUFFIX) || !importer) return null
      const file = slash(resolve(dirname(importer.split('?')[0]), source.slice(0, -SUFFIX.length)))
      if (!isInPackageSrc(file)) return null
      return PREFIX + file + ID_SUFFIX
    },
    async load(id) {
      if (!id.startsWith(PREFIX)) return null
      const file = id.slice(PREFIX.length, -ID_SUFFIX.length)
      const result = await compileWidgetCss(file, opts)
      if (!result.ok) {
        this.error(result.error)
        return null
      }
      loaded.add(id)
      for (const dep of result.dependencies) this.addWatchFile(dep)
      return `export default ${JSON.stringify(result.css)}`
    },
    hotUpdate(options) {
      if (this.environment.name !== 'client') return
      const file = slash(options.file)
      if (!isInPackageSrc(file) || !SOURCE_EXT.test(file)) return
      const mods = []
      for (const id of loaded) {
        const mod = this.environment.moduleGraph.getModuleById(id)
        if (!mod) continue
        this.environment.moduleGraph.invalidateModule(mod, new Set(), options.timestamp, true)
        mods.push(mod)
      }
      if (!mods.length) return
      return [...options.modules, ...mods.filter((m) => !options.modules.includes(m))]
    },
  }
}
