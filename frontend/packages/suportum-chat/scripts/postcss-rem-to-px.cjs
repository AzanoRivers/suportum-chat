// Plugin PostCSS propio: convierte la unidad `rem` a `px` (base 16).
//
// Por que: el `rem` depende del `font-size` del elemento <html> de la pagina host. Un host con `html { font-size: 62.5% }`
// (muy comun) achicaria todo el widget a la mitad. En px el tamano es fijo e independiente del host.
// Costo aceptado: el widget deja de escalar con la preferencia de tamano de fuente del navegador.
//
// Alcance: valores de declaraciones (incluidas custom properties como `--spacing` o `--text-*`, y funciones calc/min/max/clamp)
// y parametros de at-rules (@media, @container, @supports). No toca `url(...)`, strings ni comentarios, ni nombres como `--remove`.
// Debe correr DESPUES de @tailwindcss/postcss (cuando ya generó sus utilidades).
'use strict'

const BASE_PX = 16
// Alternancia: primero lo que hay que saltar tal cual (url, strings, comentarios), al final un numero con `rem`.
// El lookbehind evita tomar sufijos de identificadores (`a-2rem`, `x1rem`); el signo, si lo hay, entra en el numero.
const TOKEN = /url\([^)]*\)|"(?:[^"\x5c]|\x5c.)*"|'(?:[^'\x5c]|\x5c.)*'|\/\*[\s\S]*?\*\/|(?<![\w.#$-])([+-]?(?:\d+\.?\d*|\.\d+))rem(?![\w-])/gi

/** Convierte cada `<n>rem` del texto a `<n*16>px`. `0rem` queda como `0`. Redondea a 3 decimales. */
function convertRemToPx(text) {
  if (typeof text !== 'string' || !/rem/i.test(text)) return text
  return text.replace(TOKEN, (match, num) => {
    if (num === undefined) return match
    const px = Math.round(parseFloat(num) * BASE_PX * 1000) / 1000
    if (px === 0) return '0'
    return `${px}px`
  })
}

const plugin = () => ({
  postcssPlugin: 'suportum-rem-to-px',
  OnceExit(root) {
    root.walkDecls((decl) => {
      const next = convertRemToPx(decl.value)
      if (next !== decl.value) decl.value = next
    })
    root.walkAtRules((atRule) => {
      const next = convertRemToPx(atRule.params)
      if (next !== atRule.params) atRule.params = next
    })
  },
})
plugin.postcss = true

module.exports = plugin
module.exports.convertRemToPx = convertRemToPx
