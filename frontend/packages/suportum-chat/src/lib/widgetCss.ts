// CSS compilado del widget como string (feature 19 fase 2). Lo resuelven `scripts/esbuild-plugin-widget-css.cjs` (build de tsup)
// y `scripts/vite-plugin-widget-css.mjs` (dev de la demo) con la misma cadena postcss: tailwind -> rem a px -> prefijado
// `.suportum-root` -> --tw-* incondicionales. Nunca se importa como hoja global: `atoms/ShadowHost.tsx` lo pone dentro del shadow.
import css from '../styles/tailwind.css?inline'

export const WIDGET_CSS: string = css
