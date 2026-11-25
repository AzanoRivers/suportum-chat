// Plugin PostCSS scripts/postcss-rem-to-px.cjs: rem a px (base 16), sin tocar url(), strings, comentarios ni nombres.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const require = createRequire(import.meta.url)
const plugin = require('../scripts/postcss-rem-to-px.cjs')
const convert: (text: string) => string = plugin.convertRemToPx

test('convierte un valor simple', () => {
  assert.equal(convert('1rem'), '16px')
  assert.equal(convert('2rem'), '32px')
  assert.equal(convert('1.5rem 3rem'), '24px 48px')
})

test('convierte decimales con y sin cero inicial, sin perder precision', () => {
  assert.equal(convert('.25rem'), '4px')
  assert.equal(convert('0.875rem'), '14px')
  assert.equal(convert('.0625rem'), '1px')
  assert.equal(convert('0.7rem'), '11.2px')
  assert.equal(convert('.72rem'), '11.52px')
  assert.equal(convert('0.1234rem'), '1.974px')
})

test('convierte negativos', () => {
  assert.equal(convert('-0.5rem'), '-8px')
  assert.equal(convert('0 -1rem'), '0 -16px')
  assert.equal(convert('-.25rem'), '-4px')
})

test('0rem queda como 0', () => {
  assert.equal(convert('0rem'), '0')
  assert.equal(convert('0.0rem 1rem'), '0 16px')
})

test('convierte dentro de calc, min, max y clamp', () => {
  assert.equal(convert('calc(100% - 2rem)'), 'calc(100% - 32px)')
  assert.equal(convert('calc(var(--spacing) * 4 + .5rem)'), 'calc(var(--spacing) * 4 + 8px)')
  assert.equal(convert('min(90vw, 24rem)'), 'min(90vw, 384px)')
  assert.equal(convert('max(1rem, 2vw)'), 'max(16px, 2vw)')
  assert.equal(convert('clamp(1rem, 2.5vw, 3rem)'), 'clamp(16px, 2.5vw, 48px)')
})

test('convierte los parametros de @media, @container y @supports', () => {
  const out: string[] = []
  const root = {
    walkDecls: () => {},
    walkAtRules: (cb: (r: { params: string }) => void) => {
      for (const params of ['(min-width: 40rem)', '(min-width:48rem) and (max-width:64rem)', '(width >= 24rem)', '(hover: hover)']) {
        const r = { params }
        cb(r)
        out.push(r.params)
      }
    },
  }
  plugin().OnceExit(root)
  assert.deepEqual(out, ['(min-width: 640px)', '(min-width:768px) and (max-width:1024px)', '(width >= 384px)', '(hover: hover)'])
})

test('convierte los valores de declaraciones, incluidas las custom properties', () => {
  const decls = [
    { prop: '--spacing', value: '.25rem' },
    { prop: '--text-sm', value: '.875rem' },
    { prop: '--container-md', value: '28rem' },
    { prop: 'padding', value: '0 1rem' },
    { prop: '--remove', value: 'none' },
  ]
  const root = { walkDecls: (cb: (d: { prop: string; value: string }) => void) => decls.forEach(cb), walkAtRules: () => {} }
  plugin().OnceExit(root)
  assert.deepEqual(
    decls.map((d) => d.value),
    ['4px', '14px', '448px', '0 16px', 'none'],
  )
})

test('no toca texto que contiene "rem" y no es una unidad', () => {
  assert.equal(convert('var(--remove)'), 'var(--remove)')
  assert.equal(convert('--remainder'), '--remainder')
  assert.equal(convert('rem'), 'rem')
  assert.equal(convert('theremin'), 'theremin')
  assert.equal(convert('a-2rem'), 'a-2rem')
  assert.equal(convert('x1rem'), 'x1rem')
  assert.equal(convert('1remx'), '1remx')
})

test('no toca url(), strings ni comentarios', () => {
  assert.equal(convert('url(img-2rem.png) 1rem'), 'url(img-2rem.png) 16px')
  assert.equal(convert("url('a/1rem/b.svg')"), "url('a/1rem/b.svg')")
  assert.equal(convert('"gap 1rem" 2rem'), '"gap 1rem" 32px')
  assert.equal(convert("content: '2rem'"), "content: '2rem'")
  assert.equal(convert('/* 1rem */ 1rem'), '/* 1rem */ 16px')
})

test('es idempotente y no falla con valores vacios', () => {
  assert.equal(convert(convert('1.5rem')), '24px')
  assert.equal(convert(''), '')
})
