// Tiempo relativo ("Hace 3h") a partir de una fecha ISO. Los textos salen de common.timeAgo.*.
// Una fecha invalida devuelve cadena vacia en vez de "NaN".
// `now` (ms) permite que una lista con reloj propio (tick por minuto) recalcule todas las tarjetas con el mismo instante.
export function relativeTime(dateStr: string, t: (key: string) => string, now: number = Date.now()): string {
  const time = new Date(dateStr).getTime()
  if (Number.isNaN(time)) return ''
  const diff = Math.max(0, Math.floor((now - time) / 1000))
  if (diff < 60) return t('common.timeAgo.justNow')
  if (diff < 3600) return t('common.timeAgo.minutes').replace('{n}', String(Math.floor(diff / 60)))
  if (diff < 86400) return t('common.timeAgo.hours').replace('{n}', String(Math.floor(diff / 3600)))
  return t('common.timeAgo.days').replace('{n}', String(Math.floor(diff / 86400)))
}
