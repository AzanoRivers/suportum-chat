import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['cjs', 'esm'],
  dts: false,
  external: ['react', 'react-dom'],
  clean: true,
  injectStyle: true,
  // El sonido de aviso viaja dentro del paquete, sin pedir archivos extra al sitio que lo integra.
  loader: { '.wav': 'dataurl' },
  minify: true,
  sourcemap: false,
  treeshake: true,
})
