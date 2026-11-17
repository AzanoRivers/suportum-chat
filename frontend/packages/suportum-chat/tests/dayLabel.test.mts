// Pruebas de los dias en hora LOCAL del chat (lib/dayLabel.ts): separadores de fecha y chip flotante.
// `created_at` llega en UTC; agrupar por `created_at.slice(0, 10)` agrupaba por dia UTC y un mensaje enviado de noche
// caia bajo el dia siguiente. Cada prueba fija su zona horaria (Node relee TZ al asignarla) y la restaura.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dayDiff, formatDayLabel, localDayKey } from '../src/lib/dayLabel.ts'

const TEXTS: Record<string, string> = { 'chat.today': 'Hoy', 'chat.yesterday': 'Ayer', 'chat.daysAgo': 'Hace {n} días' }
const t = (key: string) => TEXTS[key] ?? key

function inZone<T>(zone: string, fn: () => T): T {
  const previous = process.env.TZ
  process.env.TZ = zone
  try {
    return fn()
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

test('un mensaje cerca de la medianoche UTC cae en el dia local correcto', () => {
  // 02:30Z del 21: en Colombia (UTC-5) todavia es la noche del 20
  const iso = '2026-10-21T02:30:00Z'
  const expected: Record<string, string> = {
    'America/Bogota': '2026-10-20',
    'America/New_York': '2026-10-20',
    UTC: '2026-10-21',
    'Europe/Madrid': '2026-10-21',
    'Pacific/Auckland': '2026-10-21',
  }
  for (const [zone, day] of Object.entries(expected)) {
    assert.equal(inZone(zone, () => localDayKey(iso)), day, zone)
  }
  // El corte viejo por texto siempre daba el dia UTC
  assert.equal(iso.slice(0, 10), '2026-10-21')
})

test('etiquetas: Hoy, Ayer, Hace 2 dias y, desde el tercero, la fecha', () => {
  assert.equal(formatDayLabel('2026-10-21', '2026-10-21', t), 'Hoy')
  assert.equal(formatDayLabel('2026-10-20', '2026-10-21', t), 'Ayer')
  assert.equal(formatDayLabel('2026-10-19', '2026-10-21', t), 'Hace 2 días')
  assert.equal(formatDayLabel('2026-10-18', '2026-10-21', t), '18/10/2026')
})

test('cruces de mes, de ano y ano bisiesto', () => {
  assert.equal(formatDayLabel('2026-09-30', '2026-10-01', t), 'Ayer')
  assert.equal(formatDayLabel('2025-12-31', '2026-01-01', t), 'Ayer')
  assert.equal(dayDiff('2028-02-28', '2028-03-01'), 2)
})

test('cambios de horario (dias de 23 y 25 horas) no alteran la diferencia de calendario', () => {
  assert.equal(dayDiff('2026-03-07', '2026-03-09'), 2)
  assert.equal(dayDiff('2026-10-24', '2026-10-26'), 2)
})

test('una fecha futura (reloj del servidor adelantado) cuenta como hoy', () => {
  assert.equal(formatDayLabel('2026-10-23', '2026-10-21', t), 'Hoy')
})

test('fechas invalidas no rompen nada', () => {
  assert.equal(dayDiff('x', '2026-10-21'), null)
  assert.equal(localDayKey('no-es-fecha'), '')
  assert.equal(formatDayLabel('abc', '2026-10-21', t), 'abc')
})
