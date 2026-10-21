// Fecha numerica con hora, en hora local: "21-10-2026 14:32"
export function formatNumericDateTime(isoString: string): string {
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return isoString
  const pad = (n: number) => String(n).padStart(2, '0')
  const day = `${pad(date.getDate())}-${pad(date.getMonth() + 1)}-${date.getFullYear()}`
  return `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// Fecha corta para tarjetas: "20 oct 2026, 14:32" / "Oct 20, 2026, 2:32 PM"
export function formatChatDate(isoString: string, locale: string): string {
  try {
    return new Date(isoString).toLocaleString(locale === 'es' ? 'es-ES' : 'en-US', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return isoString
  }
}
