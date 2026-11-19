// Pruebas del motor generico de maquinas de estados (lib/machines/engine.ts): mismas propiedades que el del backend.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ANY, GUARD_ERROR, GUARD_UNRESOLVED, NO_TRANSITION, STAY, UNKNOWN_STATE,
  computed, createMachine, createMachineFromTable, guard,
  type MachineTable,
} from '../src/lib/machines/engine.ts'

type S = 'draft' | 'review' | 'done' | 'dead'
type E = 'submit' | 'approve' | 'reject' | 'poke' | 'retarget'
interface Ctx { role: string; ready: boolean }
interface Pay { to?: S }

const isEditor = guard<Ctx, Pay>('is_editor', (ctx) => (ctx.role === 'editor' ? null : 'FORBIDDEN'))
const isReady = guard<Ctx, Pay>('is_ready', (ctx) => (ctx.ready ? null : 'NOT_READY'))
const explode = (): never => { throw new Error('bug') }
const boom = guard<Ctx, Pay>('boom', explode)
const toPayload = computed<S, Ctx, Pay>('to_payload', (_ctx, payload) => payload?.to ?? 'draft')
const toBroken = computed<S, Ctx, Pay>('to_broken', explode)

const STATES = [
  { name: 'draft' as const, final: false },
  { name: 'review' as const, final: false },
  { name: 'done' as const, final: true },
  { name: 'dead' as const, final: true },
]

const machine = createMachine<S, E, Ctx, Pay>({
  name: 'toy',
  initial: 'draft',
  states: STATES,
  transitions: [
    { source: 'draft', event: 'submit', target: 'review', guards: [isEditor, isReady], label: 'submit' },
    { source: 'review', event: 'approve', target: 'done', guards: [isEditor] },
    { source: ['draft', 'review'], event: 'reject', target: 'dead', guards: [isReady] },
    { source: ANY, event: 'poke', target: STAY },
    { source: ANY, event: 'retarget', target: toPayload, guards: [isEditor] },
    { source: 'draft', event: 'poke', target: 'review' },
  ],
})

const editor: Ctx = { role: 'editor', ready: true }

test('guardas en orden: el primer fallo gana', () => {
  assert.deepEqual(machine.fire('draft', 'submit', { role: 'guest', ready: false }), { ok: false, code: 'FORBIDDEN' })
  assert.deepEqual(machine.fire('draft', 'submit', { role: 'editor', ready: false }), { ok: false, code: 'NOT_READY' })
  assert.deepEqual(machine.fire('draft', 'submit', editor), { ok: true, target: 'review' })
})

test('sin transicion: NO_TRANSITION, y UNKNOWN_STATE si el estado no existe', () => {
  assert.deepEqual(machine.fire('done', 'submit', editor), { ok: false, code: NO_TRANSITION })
  assert.deepEqual(machine.fire('ghost', 'submit', editor), { ok: false, code: UNKNOWN_STATE })
})

test('origen ANY y conjunto de origenes', () => {
  for (const s of ['draft', 'review', 'done', 'dead'] as const) assert.equal(machine.can(s, 'retarget', editor).ok, true)
  assert.equal(machine.can('draft', 'reject', editor).ok, true)
  assert.equal(machine.can('review', 'reject', editor).ok, true)
  assert.equal(machine.can('done', 'reject', editor).ok, false)
})

test('STAY deja el estado y el destino calculado sale del evento', () => {
  assert.deepEqual(machine.fire('review', 'poke', editor), { ok: true, target: 'review' })
  assert.deepEqual(machine.fire('review', 'retarget', editor, { to: 'done' }), { ok: true, target: 'done' })
  assert.deepEqual(machine.fire('review', 'retarget', editor), { ok: true, target: 'draft' })
})

test('gana la primera transicion que pasa, en orden de declaracion', () => {
  // draft + poke: la de ANY (STAY) esta antes que la de draft (review).
  assert.deepEqual(machine.fire('draft', 'poke', editor), { ok: true, target: 'draft' })
})

test('si ninguna pasa se devuelve el fallo de la primera candidata', () => {
  const m = createMachine<S, E, Ctx, Pay>({
    name: 'two',
    initial: 'draft',
    states: STATES,
    transitions: [
      { source: 'draft', event: 'submit', target: 'review', guards: [isEditor] },
      { source: ANY, event: 'submit', target: 'done', guards: [isReady] },
    ],
  })
  assert.deepEqual(m.fire('draft', 'submit', { role: 'guest', ready: false }), { ok: false, code: 'FORBIDDEN' })
  assert.deepEqual(m.fire('draft', 'submit', { role: 'guest', ready: true }), { ok: true, target: 'done' })
})

test('allowedEvents: los que pasan, en orden de declaracion', () => {
  assert.deepEqual(machine.allowedEvents('draft', editor), ['submit', 'reject', 'poke', 'retarget'])
  assert.deepEqual(machine.allowedEvents('draft', { role: 'guest', ready: false }), ['poke'])
})

test('estados finales', () => {
  assert.deepEqual([...machine.finalStates], ['done', 'dead'])
  assert.equal(machine.isFinal('done'), true)
  assert.equal(machine.isFinal('draft'), false)
  assert.equal(machine.isFinal('ghost'), false)
})

test('nada lanza: una guarda o un destino que fallan se niegan con GUARD_ERROR', () => {
  const m = createMachine<S, E, Ctx, Pay>({
    name: 'bugs',
    initial: 'draft',
    states: STATES,
    transitions: [
      { source: 'draft', event: 'submit', target: 'review', guards: [boom] },
      { source: 'draft', event: 'retarget', target: toBroken },
    ],
  })
  assert.deepEqual(m.fire('draft', 'submit', editor), { ok: false, code: GUARD_ERROR })
  assert.deepEqual(m.fire('draft', 'retarget', editor), { ok: false, code: GUARD_ERROR })
})

test('toDict es estable: orden de eventos, origenes ordenados, guardas por nombre', () => {
  const d = machine.toDict()
  assert.deepEqual(d.events, ['submit', 'approve', 'reject', 'poke', 'retarget'])
  assert.deepEqual(d.states[2], { name: 'done', final: true })
  assert.deepEqual(d.transitions[2].source, ['draft', 'review'])
  assert.deepEqual(d.transitions[0].guards, ['is_editor', 'is_ready'])
  assert.equal(d.transitions[0].label, 'submit')
  assert.equal(d.transitions[1].label, null)
  assert.equal(d.transitions[3].source, 'ANY')
  assert.equal(d.transitions[3].target, 'STAY')
  assert.deepEqual(d.transitions[4].target, { computed: 'to_payload' })
  assert.deepEqual(machine.toDict(), d)
  assert.ok(machine.describe().includes('machine toy'))
})

test('validate detecta definiciones rotas y acepta las buenas', () => {
  assert.deepEqual(machine.validate(), [])
  const bad = createMachine<S, E, Ctx, Pay>({
    name: 'bad',
    initial: 'ghost' as S,
    states: [{ name: 'draft', final: false }],
    transitions: [{ source: 'nowhere' as S, event: 'submit', target: 'nope' as S }],
  })
  assert.equal(bad.validate().length, 3)
})

test('createMachineFromTable: implementa por nombre, las guardas del servidor pasan y lo desconocido se niega', () => {
  const table: MachineTable = {
    name: 't',
    initial: 'a',
    states: [{ name: 'a', final: false }, { name: 'b', final: true }],
    events: ['go', 'jump'],
    transitions: [
      { source: 'a', event: 'go', target: 'b', guards: ['known', 'server_side'], label: null },
      { source: 'a', event: 'jump', target: 'b', guards: ['mystery'], label: null },
    ],
    meta: {},
  }
  const m = createMachineFromTable<'a' | 'b', 'go' | 'jump', { ok: boolean }, undefined>(table, {
    guards: { known: (ctx) => (ctx.ok ? null : 'NOPE') },
    serverGuards: ['server_side'],
    targets: {},
  })
  assert.deepEqual(m.fire('a', 'go', { ok: true }), { ok: true, target: 'b' })
  assert.deepEqual(m.fire('a', 'go', { ok: false }), { ok: false, code: 'NOPE' })
  assert.deepEqual(m.fire('a', 'jump', { ok: true }), { ok: false, code: GUARD_UNRESOLVED })
  assert.deepEqual([...m.unresolvedGuards], ['mystery'])
  assert.deepEqual(m.toDict().transitions[0].guards, ['known', 'server_side'])
})
