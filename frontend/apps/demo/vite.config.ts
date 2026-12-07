import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
// El widget lleva su CSS DENTRO de su shadow root (feature 19 fase 2). Este plugin compila ese CSS con la MISMA cadena postcss
// que el build del paquete (tailwind, rem a px, prefijado, --tw-*), asi lo que se ve aqui es exactamente lo que se publica, y
// lo actualiza por HMR al editar cualquier archivo de packages/suportum-chat/src. La demo ya no usa @tailwindcss/vite: su
// propio CSS (demo.css) es CSS plano y no debe pasar por el prefijado `.suportum-root`.
import suportumWidgetCss from '../../packages/suportum-chat/scripts/vite-plugin-widget-css.mjs'
// Paginas de prueba de aislamiento (feature 19 fase 4): `isolation/*.html`. El plugin genera el CSS Tailwind real de `host-tailwind.html`.
import hostTailwind from './isolation/vite-plugin-host-tailwind.mjs'

export default defineConfig({
  plugins: [suportumWidgetCss(), hostTailwind(), react()],
  build: {
    // Sin <link rel="modulepreload">: el helper de Vite los agregaba al <head> de la pagina host DESPUES de la foto "antes" (por los
    // import() del propio verificador). En una pagina hostil donde el <head> se renderiza como texto, un <link> vacio puede mover un
    // salto de linea y cambiar la altura de la pagina sin que el widget intervenga. La pagina host no debe mutar tras la foto.
    modulePreload: false,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        'isolation/clean': fileURLToPath(new URL('./isolation/clean.html', import.meta.url)),
        'isolation/hostile': fileURLToPath(new URL('./isolation/hostile.html', import.meta.url)),
        'isolation/host-tailwind': fileURLToPath(new URL('./isolation/host-tailwind.html', import.meta.url)),
        'isolation/host-plain': fileURLToPath(new URL('./isolation/host-plain.html', import.meta.url)),
      },
    },
  },
  server: {
    port: 5173,
    fs: { allow: ['../..'] },
  },
  resolve: {
    alias: {
      'suportum-chat': fileURLToPath(new URL('../../packages/suportum-chat/src/index.ts', import.meta.url)),
    },
  },
})
