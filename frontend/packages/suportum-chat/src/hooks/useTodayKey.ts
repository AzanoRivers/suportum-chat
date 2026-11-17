import { useEffect, useState } from 'react'
import { localDayKey } from '../lib/dayLabel'

/**
 * Dia local actual ("YYYY-MM-DD"). Cambia solo cuando pasa la medianoche local, asi "Hoy" y "Ayer"
 * se actualizan aunque el widget lleve horas abierto sin recibir mensajes. Los temporizadores se
 * frenan en pestanas ocultas, por eso tambien se recalcula al volver a la pestana o a la ventana.
 */
export function useTodayKey(): string {
  const [todayKey, setTodayKey] = useState(() => localDayKey(new Date()))

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null

    const refresh = () => {
      const next = localDayKey(new Date())
      setTodayKey((prev) => (prev === next ? prev : next))
    }

    const scheduleNextMidnight = () => {
      if (timer !== null) clearTimeout(timer)
      const now = new Date()
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1)
      timer = setTimeout(() => {
        refresh()
        scheduleNextMidnight()
      }, nextMidnight.getTime() - now.getTime())
    }

    const onReturn = () => {
      if (document.hidden) return
      refresh()
      scheduleNextMidnight()
    }

    scheduleNextMidnight()
    document.addEventListener('visibilitychange', onReturn)
    window.addEventListener('focus', onReturn)

    return () => {
      if (timer !== null) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onReturn)
      window.removeEventListener('focus', onReturn)
    }
  }, [])

  return todayKey
}
