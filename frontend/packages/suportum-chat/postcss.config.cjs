// Orden (importa): 1) Tailwind genera utilidades y tokens, 2) rem a px sobre el CSS ya generado, 3) prefijado .suportum-root,
// 4) --tw-* incondicionales (sin @property, que un shadow root ignora) sobre el CSS ya prefijado.
// Esta es la UNICA cadena: la usan el build de tsup (scripts/compile-widget-css.cjs) y el dev de la demo (plugin de Vite).
const tailwind = require('@tailwindcss/postcss')
const remToPx = require('./scripts/postcss-rem-to-px.cjs')
const prefixSelector = require('postcss-prefix-selector')
const twProperties = require('./scripts/postcss-tw-properties.cjs')

module.exports = {
  plugins: [
    // optimize: false FIJO. Por defecto Tailwind optimiza (lightningcss) cuando NODE_ENV=production, y `vite build` lo fija: el CSS de
    // la demo saldria distinto al del build del paquete. El minificado es un paso final aparte (compile-widget-css.cjs).
    tailwind({ optimize: false }),
    remToPx(),
    prefixSelector({
      prefix: '.suportum-root',
      transform(prefix, selector, prefixedSelector) {
        // No double-scope: reglas que ya tienen .suportum-root como parte del selector
        if (selector.includes('.suportum-root')) return selector;
        // :host es el propio elemento host del shadow root: no se prefija (regla :host del reset y `:root, :host` del tema)
        if (selector.includes(':host')) return selector;
        // :root, html, body: redirigir a .suportum-root para no afectar el documento host
        if (selector === ':root' || selector === 'html' || selector === 'body') return prefix;
        return prefixedSelector;
      },
    }),
    twProperties(),
  ],
};
