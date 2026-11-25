// Orden (importa): 1) Tailwind genera utilidades y tokens, 2) rem a px sobre el CSS ya generado, 3) prefijado .suportum-root.
const tailwind = require('@tailwindcss/postcss')
const remToPx = require('./scripts/postcss-rem-to-px.cjs')
const prefixSelector = require('postcss-prefix-selector')

module.exports = {
  plugins: [
    tailwind(),
    remToPx(),
    prefixSelector({
      prefix: '.suportum-root',
      transform(prefix, selector, prefixedSelector) {
        // No double-scope: reglas que ya tienen .suportum-root como parte del selector
        if (selector.includes('.suportum-root')) return selector;
        // :root, html, body: redirigir a .suportum-root para no afectar el documento host
        if (selector === ':root' || selector === 'html' || selector === 'body') return prefix;
        return prefixedSelector;
      },
    }),
  ],
};
