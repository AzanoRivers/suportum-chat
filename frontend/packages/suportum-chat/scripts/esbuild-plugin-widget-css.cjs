// Plugin esbuild (para tsup): resuelve `<ruta>.css?inline` y lo convierte en `export default "<css>"` usando la cadena
// postcss del paquete (ver `compile-widget-css.cjs`). Asi el CSS llega al componente como string y se renderiza dentro del
// shadow root; ya no existe `injectStyle` (que lo habria puesto en `document.head`).
//
// Alternativa descartada: un script de pre-build que genere un modulo TS con el string. Obligaba a un paso extra antes de
// `tsup`, ensuciaba el arbol con un archivo generado y no servia al dev de la demo. Un plugin se engancha donde ya esta el
// import y se reusa (misma funcion) en el plugin de Vite.
'use strict'

const { resolve } = require('node:path')
const { compileWidgetCss } = require('./compile-widget-css.cjs')

const NAMESPACE = 'suportum-widget-css'
const SUFFIX = '?inline'

/** Convierte el resultado de la compilacion en el modulo JS que importa el componente. */
function toModule(css) {
  return `export default ${JSON.stringify(css)}`
}

const widgetCssPlugin = (opts = {}) => ({
  name: 'suportum-widget-css',
  setup(build) {
    build.onResolve({ filter: /\.css\?inline$/ }, (args) => ({
      // El path conserva `?inline`: los plugins internos de tsup filtran `\.css$` en cualquier namespace y lo procesarian.
      path: resolve(args.resolveDir, args.path),
      namespace: NAMESPACE,
    }))
    build.onLoad({ filter: /.*/, namespace: NAMESPACE }, async (args) => {
      const file = args.path.slice(0, -SUFFIX.length)
      const result = await compileWidgetCss(file, opts)
      if (!result.ok) return { errors: [{ text: result.error }] }
      return { contents: toModule(result.css), loader: 'js', watchFiles: [file, ...result.dependencies] }
    })
  },
})

module.exports = { widgetCssPlugin, toModule }
