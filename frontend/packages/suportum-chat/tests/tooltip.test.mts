// Pruebas de la logica pura del tooltip del home (lib/tooltip.ts) y de las descripciones i18n de cada app del launcher.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  HOVER_QUERY, TOOLTIP_DELAY_MS, TOOLTIP_EDGE_MARGIN_PX, TOOLTIP_FADE_MS, TOOLTIP_GRACE_MS, TOOLTIP_MAX_WIDTH_PX,
  TOOLTIP_GAP_PX, TOOLTIP_SWITCH_DELAY_MS, computeTooltipPosition, estimateTooltipHeight, getLastTooltipClosedAt, isHoverCapable, markTooltipClosed,
  resetTooltipClock, shouldScheduleTooltip, tooltipDelayFor,
  tipKeysForRole,
} from '../src/lib/tooltip.ts'
import { appsForRole } from '../src/lib/machines/directMachine.ts'
import { STAFF_ONLY_APP_IDS, VIEW_APP_IDS, isStaffOnlyApp } from '../src/lib/launcherApps.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

beforeEach(() => resetTooltipClock())

test('constantes: 0,5 s de espera, 250 ms de cambio y fundido corto', () => {
  assert.equal(TOOLTIP_DELAY_MS, 500)
  assert.equal(TOOLTIP_SWITCH_DELAY_MS, 250)
  assert.equal(TOOLTIP_FADE_MS, 120)
  assert.ok(TOOLTIP_SWITCH_DELAY_MS < TOOLTIP_DELAY_MS)
})

test('isHoverCapable: segura sin matchMedia y respeta la consulta', () => {
  assert.equal(isHoverCapable(null), false)
  assert.equal(isHoverCapable(() => { throw new Error('x') }), false)
  let asked = ''
  assert.equal(isHoverCapable((q) => { asked = q; return { matches: true } }), true)
  assert.equal(asked, HOVER_QUERY)
  assert.equal(isHoverCapable(() => ({ matches: false })), false)
})

test('shouldScheduleTooltip: solo raton con hover real; tactil nunca', () => {
  const base = { content: { title: 'Buzon', text: 'hola' }, disabled: false, source: 'pointer' as const, hoverCapable: true }
  assert.equal(shouldScheduleTooltip({ ...base, pointerType: 'mouse' }), true)
  assert.equal(shouldScheduleTooltip({ ...base, pointerType: 'touch' }), false)
  assert.equal(shouldScheduleTooltip({ ...base, pointerType: 'pen' }), false)
  assert.equal(shouldScheduleTooltip({ ...base, pointerType: 'mouse', hoverCapable: false }), false)
  assert.equal(shouldScheduleTooltip({ ...base, pointerType: 'mouse', disabled: true }), false)
  assert.equal(shouldScheduleTooltip({ ...base, pointerType: 'mouse', content: null }), false)
  assert.equal(shouldScheduleTooltip({ ...base, pointerType: 'mouse', content: { title: 'Buzon', text: '' } }), false)
})

test('shouldScheduleTooltip: el foco solo con :focus-visible', () => {
  const base = { content: { title: 'Buzon', text: 'hola' }, disabled: false, source: 'focus' as const, hoverCapable: false }
  assert.equal(shouldScheduleTooltip({ ...base, focusVisible: true }), true)
  assert.equal(shouldScheduleTooltip({ ...base, focusVisible: false }), false)
  assert.equal(shouldScheduleTooltip({ ...base, focusVisible: true, disabled: true }), false)
})

test('tooltipDelayFor: completo sin cierre previo, corto dentro de la ventana, completo fuera', () => {
  assert.equal(tooltipDelayFor(10_000, null), TOOLTIP_DELAY_MS)
  assert.equal(tooltipDelayFor(10_000, 9_900), TOOLTIP_SWITCH_DELAY_MS)
  assert.equal(tooltipDelayFor(10_000, 10_000 - TOOLTIP_GRACE_MS), TOOLTIP_SWITCH_DELAY_MS)
  assert.equal(tooltipDelayFor(10_000, 10_000 - TOOLTIP_GRACE_MS - 1), TOOLTIP_DELAY_MS)
  assert.equal(tooltipDelayFor(10_000, 10_500), TOOLTIP_DELAY_MS)
  assert.equal(tooltipDelayFor(10_000, 9_900, 100), 100)
})

test('marca del ultimo cierre: se guarda y se reinicia', () => {
  assert.equal(getLastTooltipClosedAt(), null)
  markTooltipClosed(123)
  assert.equal(getLastTooltipClosedAt(), 123)
  resetTooltipClock()
  assert.equal(getLastTooltipClosedAt(), null)
})

const bounds = { left: 0, right: 360, top: 0, bottom: 600 }

test('computeTooltipPosition: abajo por defecto y centrado en el icono', () => {
  const p = computeTooltipPosition({ left: 150, right: 210, top: 100, bottom: 160 }, bounds)
  assert.equal(p.side, 'down')
  assert.equal(p.x, 180)
  assert.equal(p.arrowX, 0)
  assert.ok(p.y > 160)
})

test('computeTooltipPosition: arriba si abajo no cabe', () => {
  const p = computeTooltipPosition({ left: 150, right: 210, top: 540, bottom: 595 }, bounds)
  assert.equal(p.side, 'up')
  assert.ok(p.y < 540)
})

test('computeTooltipPosition: clamp horizontal y flecha compensada', () => {
  const left = computeTooltipPosition({ left: 0, right: 60, top: 100, bottom: 160 }, bounds)
  assert.equal(left.x, TOOLTIP_EDGE_MARGIN_PX + TOOLTIP_MAX_WIDTH_PX / 2)
  assert.ok(left.arrowX < 0)
  const right = computeTooltipPosition({ left: 300, right: 360, top: 100, bottom: 160 }, bounds)
  assert.equal(right.x, 360 - TOOLTIP_EDGE_MARGIN_PX - TOOLTIP_MAX_WIDTH_PX / 2)
  assert.ok(right.arrowX > 0)
})

test('computeTooltipPosition: coordenadas relativas a los limites y widget estrecho', () => {
  const b = { left: 1000, right: 1160, top: 50, bottom: 650 }
  const p = computeTooltipPosition({ left: 1050, right: 1110, top: 150, bottom: 210 }, b)
  assert.equal(p.x, 80)
  assert.equal(p.arrowX, 0 + (1080 - 1080))
  assert.equal(p.y, 210 + TOOLTIP_GAP_PX - 50)
})

test('todas las apps de los tres roles y signOut tienen tooltip en es y en', () => {
  const ids = new Set<string>(['signOut'])
  for (const list of Object.values(VIEW_APP_IDS)) for (const id of list) ids.add(id)
  for (const role of ['client', 'agent', 'admin'] as const) for (const id of appsForRole(role)) ids.add(id)
  for (const [name, dict] of [['en', en], ['es', es]] as const) {
    const tips = (dict as unknown as { launcher: { tips: Record<string, string> } }).launcher.tips
    for (const id of ids) {
      const text = tips[id]
      assert.ok(typeof text === 'string' && text.length > 0, `${name}: falta launcher.tips.${id}`)
      assert.ok(text.length <= 80, `${name}: launcher.tips.${id} supera 80 caracteres (${text.length})`)
      assert.ok(!text.includes('\u2014'), `${name}: em dash en ${id}`)
    }
  }
})

test('estimateTooltipHeight: crece con el texto e incluye la linea del titulo', () => {
  const short = estimateTooltipHeight({ title: 'Buzon', text: 'Corto' })
  const long = estimateTooltipHeight({ title: 'Buzon', text: 'x'.repeat(80) })
  assert.ok(long > short)
  assert.ok(short >= 16 + 2 * 15)
})

test('computeTooltipPosition: un panel mas alto pasa a arriba cuando ya no cabe abajo', () => {
  const a = { left: 150, right: 210, top: 440, bottom: 500 }
  assert.equal(computeTooltipPosition(a, bounds, { height: 40 }).side, 'down')
  assert.equal(computeTooltipPosition(a, bounds, { height: 120 }).side, 'up')
})

test('tipKeysForRole: staff prefiere la variante Staff y client usa la base', () => {
  assert.deepEqual(tipKeysForRole('orders', 'client'), ['launcher.tips.orders'])
  assert.deepEqual(tipKeysForRole('orders', 'agent'), ['launcher.tips.ordersStaff', 'launcher.tips.orders'])
  assert.deepEqual(tipKeysForRole('inbox', 'admin'), ['launcher.tips.inboxStaff', 'launcher.tips.inbox'])
  assert.deepEqual(tipKeysForRole('inbox', null), ['launcher.tips.inbox'])
})

test('las variantes Staff de pedidos y buzon existen en es y en y respetan el limite', () => {
  for (const dict of [en, es]) {
    const tips = (dict as unknown as { launcher: { tips: Record<string, string> } }).launcher.tips
    for (const id of ['ordersStaff', 'inboxStaff']) {
      assert.ok(typeof tips[id] === 'string' && tips[id].length > 0 && tips[id].length <= 80, id)
    }
  }
})

test('sufijo (Support): lista unica de apps solo de staff, ninguna visible para el cliente', () => {
  assert.deepEqual([...STAFF_ONLY_APP_IDS], ['tickets', 'users'])
  const client = appsForRole('client')
  const staff = new Set([...appsForRole('agent'), ...appsForRole('admin')])
  for (const id of STAFF_ONLY_APP_IDS) {
    assert.ok(!client.includes(id), `${id} lo ve el cliente`)
    assert.ok(staff.has(id), `${id} no lo ve el staff`)
  }
  assert.equal(isStaffOnlyApp('tickets'), true)
  assert.equal(isStaffOnlyApp('orders'), false)
})

test('launcher.supportOnly existe en es y en, y las descripciones ya no llevan el sufijo', () => {
  for (const dict of [en, es]) {
    const l = (dict as unknown as { launcher: { supportOnly: string; tips: Record<string, string> } }).launcher
    assert.equal(l.supportOnly, '(Support)')
    for (const [id, text] of Object.entries(l.tips)) assert.ok(!text.includes('(Support)'), `launcher.tips.${id} lleva el sufijo`)
  }
})

test('estimateTooltipHeight: el sufijo alarga el titulo y puede sumar una linea', () => {
  const base = estimateTooltipHeight({ title: 'T'.repeat(22), text: 'x' })
  const withSuffix = estimateTooltipHeight({ title: 'T'.repeat(22), text: 'x', suffix: '(Support)' })
  assert.ok(withSuffix > base)
  assert.equal(estimateTooltipHeight({ title: 'Buzon', text: 'x', suffix: '(Support)' }), estimateTooltipHeight({ title: 'Buzon', text: 'x' }))
})
