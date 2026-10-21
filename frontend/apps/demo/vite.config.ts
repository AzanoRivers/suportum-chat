import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [tailwindcss(), react()],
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
