import { createRequire } from 'node:module'
import { defineConfig } from 'tsup'

// El CSS del widget NO se inyecta en el documento (`injectStyle` ya no existe): el plugin lo compila con la cadena de
// `postcss.config.cjs` y lo expone como string (`import css from '...tailwind.css?inline'`). El componente `ShadowHost` lo
// renderiza como <style> dentro del shadow root. Ver scripts/compile-widget-css.cjs.
const nodeRequire = createRequire(import.meta.url)
const { widgetCssPlugin } = nodeRequire('./scripts/esbuild-plugin-widget-css.cjs')

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['cjs', 'esm'],
  dts: false,
  external: ['react', 'react-dom'],
  clean: true,
  esbuildPlugins: [widgetCssPlugin()],
  // El sonido de aviso viaja dentro del paquete, sin pedir archivos extra al sitio que lo integra.
  loader: { '.wav': 'dataurl' },
  minify: true,
  sourcemap: false,
  treeshake: true,
})
