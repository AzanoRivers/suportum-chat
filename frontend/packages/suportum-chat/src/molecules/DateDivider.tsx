import { useI18n } from '../i18n'
import { formatDayLabel } from '../lib/dayLabel'

interface DateDividerProps {
  /** Dia local "YYYY-MM-DD" de los mensajes que siguen. */
  dayKey: string
  /** Dia local actual, de useTodayKey (uno solo para toda la lista). */
  todayKey: string
}

export function DateDivider({ dayKey, todayKey }: DateDividerProps) {
  const { t } = useI18n()
  return (
    // data-day-key lo lee MessageList para saber que dia queda arriba y mostrar el chip flotante.
    <div className="msg-date-divider" data-day-key={dayKey}>
      <div className="msg-date-divider__line" />
      <span className="msg-date-divider__label">{formatDayLabel(dayKey, todayKey, t)}</span>
      <div className="msg-date-divider__line" />
    </div>
  )
}
