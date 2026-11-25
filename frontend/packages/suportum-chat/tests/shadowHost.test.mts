// Helpers sin DOM de ShadowHost (lib/hostGuard.ts): estilos protegidos, shadow root idempotente y escudo de eventos.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  HOST_PASSED_EVENTS, HOST_PROTECTED_STYLES, HOST_STOPPED_EVENTS, SHADOW_HOST_TAG, ensureShadowRoot, protectHost, shieldHostEvents,
} from '../src/lib/hostGuard.ts'

interface StyleCall { prop: string; value: string; priority: string | undefined }

function styled(opts: { throws?: boolean } = {}) {
  const calls: StyleCall[] = []
  return {
    calls,
    style: {
      setProperty(prop: string, value: string, priority?: string) {
        if (opts.throws) throw new Error('sin estilos')
        calls.push({ prop, value, priority })
      },
    },
  }
}

test('el host es un elemento desconocido con guion (no un custom element registrado)', () => {
  assert.equal(SHADOW_HOST_TAG, 'suportum-chat-host')
  assert.ok(SHADOW_HOST_TAG.includes('-'))
})

test('protectHost aplica TODOS los estilos con prioridad important y `all: initial` va primero', () => {
  const el = styled()
  assert.equal(protectHost(el), true)
  assert.equal(el.calls.length, HOST_PROTECTED_STYLES.length)
  assert.ok(el.calls.every((c) => c.priority === 'important'))
  assert.equal(el.calls[0].prop, 'all')
  const byProp = Object.fromEntries(el.calls.map((c) => [c.prop, c.value]))
  for (const [p, v] of [['display', 'block'], ['width', '0'], ['height', '0'], ['position', 'static'], ['overflow', 'visible'], ['contain', 'none'], ['isolation', 'auto'], ['direction', 'ltr'], ['unicode-bidi', 'normal'], ['background', 'transparent'], ['border', '0'], ['margin', '0'], ['padding', '0'], ['inset', 'auto']]) {
    assert.equal(byProp[p], v, p)
  }
})

test('protectHost no lanza si el elemento no admite estilos', () => {
  assert.equal(protectHost(styled({ throws: true })), false)
})

test('ensureShadowRoot crea una vez, reutiliza y no lanza (StrictMode ejecuta el efecto dos veces)', () => {
  let attached = 0
  const root = { id: 'root' }
  const el: { shadowRoot?: typeof root | null; attachShadow?: (i: { mode: 'open' }) => typeof root } = {
    shadowRoot: null,
    attachShadow(init) {
      assert.deepEqual(init, { mode: 'open' })
      attached++
      if (el.shadowRoot) throw new Error('InvalidStateError')
      el.shadowRoot = root
      return root
    },
  }
  assert.equal(ensureShadowRoot(el), root)
  assert.equal(ensureShadowRoot(el), root)
  assert.equal(attached, 1)
})

test('ensureShadowRoot devuelve null sin attachShadow o si lanza', () => {
  assert.equal(ensureShadowRoot({}), null)
  assert.equal(ensureShadowRoot({ shadowRoot: null, attachShadow() { throw new Error('boom') } }), null)
})

test('la lista de eventos detenidos cubre teclado, texto, portapapeles, puntero, scroll y foco, sin duplicados', () => {
  for (const t of ['keydown', 'keyup', 'keypress', 'beforeinput', 'compositionstart', 'compositionupdate', 'compositionend', 'paste', 'copy', 'cut', 'mousedown', 'pointerdown', 'wheel', 'touchstart', 'touchmove', 'focusin', 'focusout', 'contextmenu', 'click', 'dblclick', 'auxclick']) {
    assert.ok(HOST_STOPPED_EVENTS.includes(t), t)
  }
  assert.equal(new Set(HOST_STOPPED_EVENTS).size, HOST_STOPPED_EVENTS.length)
})

test('los eventos que se dejan pasar a proposito NO estan en la lista de detenidos', () => {
  for (const t of HOST_PASSED_EVENTS) assert.ok(!HOST_STOPPED_EVENTS.includes(t), t)
  for (const t of ['mouseup', 'pointerup', 'pointermove']) assert.ok(HOST_PASSED_EVENTS.includes(t), t)
})

type Fn = (e: { stopPropagation(): void }) => void

function fakeTarget() {
  const listeners = new Map<string, Array<{ fn: Fn; options: unknown }>>()
  return {
    listeners,
    addEventListener(type: string, fn: Fn, options?: unknown) {
      listeners.set(type, [...(listeners.get(type) ?? []), { fn, options }])
    },
    removeEventListener(type: string, fn: Fn) {
      listeners.set(type, (listeners.get(type) ?? []).filter((l) => l.fn !== fn))
    },
    fire(type: string) {
      const e = { stopped: false, stopPropagation() { e.stopped = true } }
      for (const l of listeners.get(type) ?? []) l.fn(e)
      return e.stopped
    },
  }
}

test('shieldHostEvents detiene cada evento de la lista (burbuja, pasivo) y deja pasar el resto', () => {
  const host = fakeTarget()
  shieldHostEvents(host)
  for (const t of HOST_STOPPED_EVENTS) assert.equal(host.fire(t), true, t)
  for (const t of HOST_PASSED_EVENTS) assert.equal(host.fire(t), false, t)
  for (const t of HOST_STOPPED_EVENTS) {
    const l = host.listeners.get(t) ?? []
    assert.equal(l.length, 1, t)
    // Burbuja (sin capture) y pasivo: nunca llama a preventDefault ni bloquea el scroll.
    assert.deepEqual(l[0].options, { passive: true }, t)
  }
})

test('el retiro de shieldHostEvents quita todos los listeners y es idempotente', () => {
  const host = fakeTarget()
  const off = shieldHostEvents(host)
  off()
  off()
  for (const t of HOST_STOPPED_EVENTS) assert.equal((host.listeners.get(t) ?? []).length, 0, t)
  assert.equal(host.fire('keydown'), false)
})

test('shieldHostEvents no lanza con un destino que falla', () => {
  const bad = { addEventListener() { throw new Error('boom') }, removeEventListener() { throw new Error('boom') } }
  const off = shieldHostEvents(bad)
  off()
})
