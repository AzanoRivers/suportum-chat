// Dias calendario en hora LOCAL del navegador, para separadores de fecha y el chip flotante del chat.
//
// El servidor guarda `created_at` en UTC ("2026-10-21T02:30:00Z"). Agrupar por `created_at.slice(0, 10)`
// agrupa por dia UTC: en Colombia (UTC-5) un mensaje de las 21:30 del 20 caeria en el dia 21. Por eso el dia
// se calcula siempre con los getters locales, y la diferencia entre dias se hace sobre fechas de calendario
// (no sobre milisegundos), asi un cambio de horario (DST) con dias de 23 o 25 horas no la altera.

const DAY_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** Dia local en formato "YYYY-MM-DD". Devuelve '' si la fecha no es valida. */
export function localDayKey(input: string | Date): string {
  const date = typeof input === 'string' ? new Date(input) : input
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Dias de calendario entre dos claves "YYYY-MM-DD" (to - from). null si alguna no es valida. */
export function dayDiff(fromKey: string, toKey: string): number | null {
  const from = DAY_KEY_RE.exec(fromKey)
  const to = DAY_KEY_RE.exec(toKey)
  if (!from || !to) return null
  const fromUtc = Date.UTC(Number(from[1]), Number(from[2]) - 1, Number(from[3]))
  const toUtc = Date.UTC(Number(to[1]), Number(to[2]) - 1, Number(to[3]))
  return Math.round((toUtc - fromUtc) / 86_400_000)
}

/**
 * Etiqueta del dia: Hoy, Ayer, Hace 2 dias y, de ahi en adelante, la fecha dd/mm/yyyy.
 * Una fecha futura (reloj del servidor adelantado) se trata como hoy.
 */
export function formatDayLabel(dayKey: string, todayKey: string, t: (key: string) => string): string {
  const match = DAY_KEY_RE.exec(dayKey)
  if (!match) return dayKey

  const diff = dayDiff(dayKey, todayKey)
  if (diff === null || diff <= 0) return t('chat.today')
  if (diff === 1) return t('chat.yesterday')
  if (diff === 2) return t('chat.daysAgo').replace('{n}', '2')
  return `${match[3]}/${match[2]}/${match[1]}`
}
