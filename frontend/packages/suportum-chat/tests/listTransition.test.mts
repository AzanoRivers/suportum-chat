// Pruebas de la parte pura de la transicion de las grillas (escalonado con tope, decision de animar, contador).
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  LIST_IN_MS,
  LIST_STAGGER_CAP_MS,
  LIST_STAGGER_STEP_MS,
  bumpViewChange,
  inPhaseTotalMs,
  phaseOnTimeout,
  sameIds,
  shouldAnimateChange,
  staggerDelayMs,
  staggerStepMs,
} from '../src/lib/listTransition.ts'
import { useTicketViewStore } from '../src/store/ticketViewStore.ts'
import { useUserViewStore } from '../src/store/userViewStore.ts'

test('escalon: el maximo en listas cortas y se reduce para respetar el tope', () => {
  assert.equal(staggerStepMs(0), 0)
  assert.equal(staggerStepMs(1), 0)
  assert.equal(staggerStepMs(3), LIST_STAGGER_STEP_MS)
  assert.ok(staggerStepMs(60) < LIST_STAGGER_STEP_MS)
})

test('retraso: nunca supera el tope aunque haya 60 tarjetas', () => {
  for (const count of [2, 5, 20, 40, 60, 200]) {
    for (let i = 0; i < count; i++) assert.ok(staggerDelayMs(i, count) <= LIST_STAGGER_CAP_MS + 1e-9)
  }
  assert.ok(Math.abs(staggerDelayMs(59, 60) - LIST_STAGGER_CAP_MS) < 1e-9)
  assert.equal(staggerDelayMs(0, 60), 0)
  assert.equal(staggerDelayMs(-3, 60), 0)
})

test('retraso: crece de forma monotona con la posicion', () => {
  let prev = -1
  for (let i = 0; i < 40; i++) {
    const d = staggerDelayMs(i, 40)
    assert.ok(d >= prev)
    prev = d
  }
})

test('duracion de la fase de entrada: acotada para cualquier cantidad', () => {
  assert.ok(inPhaseTotalMs(60) <= LIST_IN_MS + LIST_STAGGER_CAP_MS + 30)
  assert.ok(inPhaseTotalMs(0) >= LIST_IN_MS)
})

test('solo anima si el contador cambio, esta habilitado y no hay reduced-motion', () => {
  const base = { seen: 1, token: 2, enabled: true, reducedMotion: false }
  assert.equal(shouldAnimateChange(base), true)
  assert.equal(shouldAnimateChange({ ...base, token: 1 }), false)
  assert.equal(shouldAnimateChange({ ...base, enabled: false }), false)
  assert.equal(shouldAnimateChange({ ...base, reducedMotion: true }), false)
})

test('fases: out pasa a in, in vuelve a idle', () => {
  assert.equal(phaseOnTimeout('out'), 'in')
  assert.equal(phaseOnTimeout('in'), 'idle')
  assert.equal(phaseOnTimeout('idle'), 'idle')
})

test('contador y comparacion de ids', () => {
  assert.equal(bumpViewChange(4, true), 5)
  assert.equal(bumpViewChange(4, false), 4)
  assert.equal(sameIds(['a', 'b'], ['a', 'b']), true)
  assert.equal(sameIds(['a', 'b'], ['b', 'a']), false)
  assert.equal(sameIds(['a'], ['a', 'b']), false)
})

// ── Senal en los stores: solo las acciones del usuario suben el contador ──
const tickets = () => useTicketViewStore.getState()
const users = () => useUserViewStore.getState()
beforeEach(() => {
  tickets().reset()
  users().reset()
})

test('tickets: filtros, orden, tamano y pagina del usuario suben el contador', () => {
  const start = tickets().viewChange
  tickets().toggleStatus('closed')
  assert.equal(tickets().viewChange, start + 1)
  tickets().setSortField('created')
  assert.equal(tickets().viewChange, start + 2)
  tickets().setSortDirection('asc')
  assert.equal(tickets().viewChange, start + 3)
  tickets().changePage(2)
  assert.equal(tickets().viewChange, start + 4)
  tickets().setPageSize(40)
  assert.equal(tickets().viewChange, start + 5)
  tickets().clearStatuses()
  assert.equal(tickets().viewChange, start + 6)
  tickets().resetFilters()
  assert.equal(tickets().viewChange, start + 7)
})

test('tickets: re-acotar la pagina (setPage) y acciones sin efecto no suben el contador', () => {
  const start = tickets().viewChange
  tickets().setPage(3)
  assert.equal(tickets().viewChange, start)
  tickets().changePage(3)
  assert.equal(tickets().viewChange, start)
  tickets().setSortField(tickets().sortField)
  tickets().setSortDirection(tickets().sortDirection)
  tickets().setStatuses([...tickets().activeStatuses])
  assert.equal(tickets().viewChange, start)
  tickets().toggleFilters()
  assert.equal(tickets().viewChange, start)
})

test('usuarios: filtros, tamano y pagina del usuario suben el contador; setPage no', () => {
  const start = users().viewChange
  users().setRoleFilter('admin')
  assert.equal(users().viewChange, start + 1)
  users().setRoleFilter('admin')
  assert.equal(users().viewChange, start + 1)
  users().setStatusFilter('inactive')
  users().toggleOnlyBanned()
  assert.equal(users().viewChange, start + 3)
  users().changePage(2)
  assert.equal(users().viewChange, start + 4)
  users().setPage(1)
  assert.equal(users().viewChange, start + 4)
  users().setPageSize(60)
  assert.equal(users().viewChange, start + 5)
  users().resetFilters()
  assert.equal(users().viewChange, start + 6)
})
