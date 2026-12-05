import { useEffect, useState } from 'react'

const MINUTE_MS = 60_000

/**
 * Reloj de baja frecuencia: devuelve `Date.now()` y lo renueva una vez por minuto, para que las vistas que muestran tiempos
 * relativos o vencimientos no queden obsoletas. Con la pestana oculta no hay tick; al volver a verse se renueva al instante.
 * El valor solo cambia cuando hace falta, asi los hijos memo reciben una prop estable entre ticks.
 */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null
    const stop = (): void => {
      if (timer !== null) clearInterval(timer)
      timer = null
    }
    const start = (): void => {
      stop()
      timer = setInterval(() => setNow(Date.now()), MINUTE_MS)
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') {
        stop()
        return
      }
      setNow(Date.now())
      start()
    }
    if (document.visibilityState !== 'hidden') start()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  return now
}
