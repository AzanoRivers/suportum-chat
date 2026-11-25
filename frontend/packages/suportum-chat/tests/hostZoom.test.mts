// Contrazoom del host (lib/hostZoom.ts): el zoom de CSS es multiplicativo, el host fija 1 / producto de los zoom de sus ancestros.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_COUNTER_ZOOM, MIN_COUNTER_ZOOM, ancestorZoom, ancestorZoomValues, applyCounterZoom, counterZoomFor, zoomProduct } from '../src/lib/hostZoom.ts'

test('zoomProduct multiplica e ignora valores no validos', () => {
  assert.equal(zoomProduct([]), 1)
  assert.equal(zoomProduct([1.5]), 1.5)
  assert.equal(zoomProduct([1.5, 2]), 3)
  assert.equal(zoomProduct([Number.NaN, 0, -2, 1.25]), 1.25)
})

interface FakeEl {
  parentElement: FakeEl | null
  zoom: string
  style: { props: Record<string, string>; setProperty: (k: string, v: string, p?: string) => void; removeProperty: (k: string) => void }
}

function chain(zooms: string[]): FakeEl {
  let parent: FakeEl | null = null
  for (const zoom of zooms) {
    const el: FakeEl = {
      parentElement: parent,
      zoom,
      style: {
        props: {},
        setProperty(k, v) { this.props[k] = v },
        removeProperty(k) { delete this.props[k] },
      },
    }
    parent = el
  }
  return parent as FakeEl
}

test('ancestorZoom lee el zoom calculado de cada ancestro y applyCounterZoom fija el inverso', () => {
  ;(globalThis as { getComputedStyle?: unknown }).getComputedStyle = (n: FakeEl) => ({ zoom: n.zoom })
  try {
    const host = chain(['1', '1.5', '2', '1'])
    assert.equal(ancestorZoom(host as never), 3)
    applyCounterZoom(host as never)
    assert.equal(host.style.props.zoom, String(1 / 3))
    const plain = chain(['1', '1'])
    plain.style.props.zoom = '9'
    applyCounterZoom(plain as never)
    assert.equal(plain.style.props.zoom, undefined)
  } finally {
    delete (globalThis as { getComputedStyle?: unknown }).getComputedStyle
  }
})

test('sin getComputedStyle (SSR) el zoom es 1 y no lanza', () => {
  const host = chain(['1', '2', '1'])
  assert.equal(ancestorZoom(host as never), 1)
})

test('counterZoomFor acota 1/z a [0.1, 10] y trata valores no validos como 1', () => {
  assert.equal(counterZoomFor(2), 0.5)
  assert.equal(counterZoomFor(1000), MIN_COUNTER_ZOOM)
  assert.equal(counterZoomFor(0.001), MAX_COUNTER_ZOOM)
  for (const bad of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(counterZoomFor(bad), 1, String(bad))
})

test('applyCounterZoom acota el contrazoom de un zoom extremo', () => {
  ;(globalThis as { getComputedStyle?: unknown }).getComputedStyle = (n: FakeEl) => ({ zoom: n.zoom })
  try {
    const host = chain(['500', '1'])
    applyCounterZoom(host as never)
    assert.equal(host.style.props.zoom, String(MIN_COUNTER_ZOOM))
  } finally {
    delete (globalThis as { getComputedStyle?: unknown }).getComputedStyle
  }
})

test('el recorrido de ancestros cruza shadow roots (el widget montado dentro de otro shadow root)', () => {
  interface N { name: string; zoom: string; parentElement: N | null; getRootNode?: () => { host: N | null } | null }
  const outerHost: N = { name: 'outer-host', zoom: '2', parentElement: { name: 'body', zoom: '1.5', parentElement: null } }
  // `inner` cuelga directamente de un shadow root (parentElement null), cuyo host es outerHost.
  const inner: N = { name: 'widget-host', zoom: '1', parentElement: null, getRootNode: () => ({ host: outerHost }) }
  const values = ancestorZoomValues(inner as never, (n) => parseFloat((n as unknown as N).zoom))
  assert.deepEqual(values, [2, 1.5])
  assert.equal(zoomProduct(values), 3)
  // Sin host (documento): termina.
  const top: N = { name: 'html', zoom: '1', parentElement: null, getRootNode: () => ({ host: null }) }
  assert.deepEqual(ancestorZoomValues(top as never, () => 1), [])
})

test('un valor de zoom no finito o no positivo en un ancestro se ignora', () => {
  interface N { zoom: string; parentElement: N | null }
  const mid: N = { zoom: 'normal', parentElement: { zoom: '2', parentElement: null } }
  const leaf: N = { zoom: '1', parentElement: mid }
  assert.equal(zoomProduct(ancestorZoomValues(leaf as never, (n) => parseFloat((n as unknown as N).zoom))), 2)
})
