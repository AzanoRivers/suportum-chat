// Capa superior del host (lib/topLayer.ts): promocion idempotente, sin lanzar, con respaldo cuando no hay Popover API.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { demoteFromTopLayer, isInTopLayer, promoteToTopLayer, reassertTopLayer, supportsTopLayer, type TopLayerElement } from '../src/lib/topLayer.ts'

interface Fake extends TopLayerElement {
  open: boolean
  calls: string[]
}

/** Elemento simulado con el comportamiento estandar: showPopover lanza InvalidStateError si ya esta abierto. */
function fake(opts: { connected?: boolean; failShow?: boolean } = {}): Fake {
  const el: Fake = {
    open: false,
    calls: [],
    popover: null,
    isConnected: opts.connected ?? true,
    matches(sel: string) {
      if (sel !== ':popover-open') return false
      return el.open
    },
    showPopover() {
      el.calls.push('show')
      if (opts.failShow) throw new Error('InvalidStateError')
      if (el.open) throw new Error('InvalidStateError')
      el.open = true
    },
    hidePopover() {
      el.calls.push('hide')
      if (!el.open) throw new Error('InvalidStateError')
      el.open = false
    },
  }
  return el
}

test('supportsTopLayer es deteccion de caracteristica', () => {
  assert.equal(supportsTopLayer(fake()), true)
  assert.equal(supportsTopLayer({}), false)
  assert.equal(supportsTopLayer({ showPopover: () => {} }), false)
})

test('promoteToTopLayer fija popover=manual y abre una sola vez (doble efecto de StrictMode)', () => {
  const el = fake()
  assert.equal(promoteToTopLayer(el), true)
  assert.equal(el.popover, 'manual')
  assert.equal(promoteToTopLayer(el), true)
  assert.deepEqual(el.calls, ['show'])
})

test('promoteToTopLayer devuelve false sin lanzar: sin API, desconectado o con showPopover que falla', () => {
  assert.equal(promoteToTopLayer({}), false)
  assert.equal(promoteToTopLayer(fake({ connected: false })), false)
  assert.equal(promoteToTopLayer(fake({ failShow: true })), false)
})

test('isInTopLayer tolera un matches que lanza (selector no soportado)', () => {
  const el: TopLayerElement = { matches: () => { throw new Error('SyntaxError') } }
  assert.equal(isInTopLayer(el), false)
  assert.equal(isInTopLayer({}), false)
})

test('demoteFromTopLayer cierra solo si esta abierto y es seguro al desmontar dos veces', () => {
  const el = fake()
  assert.equal(demoteFromTopLayer(el), true)
  assert.deepEqual(el.calls, [])
  promoteToTopLayer(el)
  assert.equal(demoteFromTopLayer(el), true)
  assert.equal(el.open, false)
  assert.equal(demoteFromTopLayer(el), true)
  assert.deepEqual(el.calls, ['show', 'hide'])
  assert.equal(demoteFromTopLayer({}), true)
})

test('re-montaje: tras desmontar y volver a conectar, promover vuelve a mostrarlo', () => {
  const el = fake()
  promoteToTopLayer(el)
  demoteFromTopLayer(el)
  assert.equal(promoteToTopLayer(el), true)
  assert.equal(el.open, true)
})

test('reassertTopLayer oculta y vuelve a mostrar (ultimo de la pila); si estaba cerrado solo muestra', () => {
  const el = fake()
  promoteToTopLayer(el)
  assert.equal(reassertTopLayer(el), true)
  assert.deepEqual(el.calls, ['show', 'hide', 'show'])
  const closed = fake()
  assert.equal(reassertTopLayer(closed), true)
  assert.deepEqual(closed.calls, ['show'])
  assert.equal(reassertTopLayer({}), false)
  assert.equal(reassertTopLayer(fake({ connected: false })), false)
})
