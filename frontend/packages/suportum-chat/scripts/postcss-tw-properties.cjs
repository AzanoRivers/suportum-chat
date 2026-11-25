// Plugin PostCSS propio: reemplaza los `@property --tw-*` de Tailwind v4 por una inicializacion incondicional.
//
// Por que: dentro de un shadow root la at-rule `@property` se ignora. Tailwind v4 emite ademas un respaldo en
// `@layer properties` envuelto en `@supports (...)` que solo se activa en navegadores SIN soporte de `@property`, asi que
// en un navegador moderno las variables `--tw-*` (ring, shadow, transform, space, divide, font-weight, tracking, leading...)
// quedarian sin valor inicial dentro del shadow y utilidades como `ring-2` o `shadow-lg` se romperian.
//
// Que hace (debe correr DESPUES del prefijado, sobre el CSS final):
//  a) quita todas las reglas `@property --tw-*` (cero `@property` en el CSS publicado);
//  b) borra el bloque `@layer properties { @supports ... }` y lo sustituye por una regla incondicional acotada al widget
//     que inicializa cada `--tw-*` con el `initial-value` de su `@property` (o `initial` si no lo declara).
//
// La regla se queda dentro de `@layer properties` (que Tailwind declara primero, `@layer properties;`): es la capa de
// menor prioridad, asi las utilidades (`@layer utilities`) siempre ganan. Fuera de capa ganaria a las utilidades. Una capa
// no es una condicion: la regla se aplica siempre, sin `@supports`.
'use strict'

const DEFAULT_SELECTORS = ['.suportum-root', '.suportum-root *', '.suportum-root ::before', '.suportum-root ::after', '.suportum-root ::backdrop']
const LAYER = 'properties'

/** Valor inicial de un `@property`: su `initial-value`, o `initial` (valor invalido garantizado) si no lo declara. */
function initialValueOf(atRule) {
  let value = 'initial'
  atRule.walkDecls('initial-value', (decl) => {
    value = decl.value.trim() || 'initial'
  })
  return value
}

const plugin = (opts = {}) => {
  const selectors = Array.isArray(opts.selectors) && opts.selectors.length ? opts.selectors : DEFAULT_SELECTORS
  return {
    postcssPlugin: 'suportum-tw-properties',
    OnceExit(root, { AtRule, Rule, Declaration }) {
      const initials = new Map()
      const properties = []
      root.walkAtRules('property', (atRule) => {
        const name = atRule.params.trim()
        if (!name.startsWith('--tw-')) return
        initials.set(name, initialValueOf(atRule))
        properties.push(atRule)
      })
      if (!properties.length) return
      for (const atRule of properties) atRule.remove()

      // Se descarta el respaldo condicional de Tailwind (bloque con cuerpo). La declaracion `@layer properties;` se conserva.
      let anchor = null
      let hasOrderStatement = false
      root.walkAtRules('layer', (atRule) => {
        if (atRule.params.trim() !== LAYER) return
        if (atRule.nodes === undefined) {
          hasOrderStatement = true
          return
        }
        if (!anchor) anchor = atRule
        else atRule.remove()
      })

      const layer = new AtRule({ name: 'layer', params: LAYER })
      const rule = new Rule({ selector: selectors.join(',') })
      for (const [prop, value] of initials) rule.append(new Declaration({ prop, value }))
      layer.append(rule)

      if (anchor) {
        anchor.replaceWith(layer)
      } else {
        if (!hasOrderStatement) root.prepend(new AtRule({ name: 'layer', params: LAYER }))
        root.append(layer)
      }
    },
  }
}
plugin.postcss = true

module.exports = plugin
module.exports.DEFAULT_SELECTORS = DEFAULT_SELECTORS
