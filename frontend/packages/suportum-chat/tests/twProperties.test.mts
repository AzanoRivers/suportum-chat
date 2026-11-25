// Plugin PostCSS scripts/postcss-tw-properties.cjs: @property --tw-* a inicializacion incondicional (feature 19 fase 2).
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const require = createRequire(import.meta.url)
const postcss = require('postcss')
const twProperties = require('../scripts/postcss-tw-properties.cjs')

async function run(css: string, opts?: object): Promise<string> {
  const out = await postcss([twProperties(opts)]).process(css, { from: undefined })
  return out.css
}

// Forma que emite Tailwind v4: @property sueltos, `@layer properties;` y el respaldo condicional con @supports.
const TAILWIND = [
  '@layer properties;',
  '.suportum-root .a{color:red}',
  '@property --tw-translate-x{syntax:"*";inherits:false;initial-value:0}',
  '@property --tw-rotate-x{syntax:"*";inherits:false}',
  '@property --tw-shadow-alpha{syntax:"<percentage>";inherits:false;initial-value:100%}',
  '@property --tw-ring-offset-color{syntax:"*";inherits:false;initial-value:#fff}',
  '@layer properties{@supports ((-webkit-hyphens: none)) or ((-moz-orient: inline)){.suportum-root *,.suportum-root ::before{--tw-translate-x:0;--tw-rotate-x:initial}}}',
].join('')

test('quita todos los @property --tw-*', async () => {
  const out = await run(TAILWIND)
  assert.equal(out.includes('@property'), false)
})

test('quita el @supports del respaldo y deja la regla incondicional dentro de @layer properties', async () => {
  const out = await run(TAILWIND)
  assert.equal(out.includes('@supports'), false)
  assert.match(out, /@layer properties\s*\{[^{}]*\{[^}]*--tw-translate-x:\s*0;/)
})

test('usa el initial-value de cada @property y `initial` cuando no lo declara', async () => {
  const out = await run(TAILWIND)
  assert.match(out, /--tw-translate-x:\s*0;/)
  assert.match(out, /--tw-rotate-x:\s*initial;/)
  assert.match(out, /--tw-shadow-alpha:\s*100%;/)
  assert.match(out, /--tw-ring-offset-color:\s*#fff/)
})

test('acota la regla al widget y conserva `@layer properties;` y el resto del CSS', async () => {
  const out = await run(TAILWIND)
  assert.match(out, /^@layer properties;/)
  assert.match(out, /\.suportum-root \.a\{color:red\}/)
  const rule = /@layer properties\s*\{\s*([^{}]*)\{/.exec(out)
  assert.ok(rule)
  assert.deepEqual(
    rule[1].split(',').map((s: string) => s.trim()),
    ['.suportum-root', '.suportum-root *', '.suportum-root ::before', '.suportum-root ::after', '.suportum-root ::backdrop'],
  )
})

test('acepta selectores propios y no toca @property que no sean --tw-*', async () => {
  const css = '@property --other{syntax:"*";inherits:false}' + TAILWIND
  const out = await run(css, { selectors: [':host *'] })
  assert.match(out, /@property --other/)
  assert.match(out, /:host \*\s*\{/)
  assert.equal(out.includes('.suportum-root *'), false)
})

test('sin @property --tw-* no cambia nada', async () => {
  const css = '@layer properties;.suportum-root .a{color:red}'
  assert.equal(await run(css), css)
})

test('si falta el respaldo de Tailwind lo genera igual (y la declaracion del orden de capas)', async () => {
  const out = await run('.suportum-root .a{--tw-ring-inset:1}@property --tw-ring-inset{syntax:"*";inherits:false}')
  assert.match(out, /^@layer properties;/)
  assert.match(out, /@layer properties\s*\{[^{}]*\{\s*--tw-ring-inset:\s*initial/)
})

test('es idempotente', async () => {
  const once = await run(TAILWIND)
  assert.equal(await run(once), once)
})
