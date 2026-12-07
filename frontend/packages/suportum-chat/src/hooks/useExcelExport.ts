import { useCallback, useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import type { Feedback } from '../atoms/FeedbackBanner'
import { apiClient } from '../lib/api'
import { downloadHostOf, saveBlobFile } from '../lib/downloadBlob'
import { exportErrorTone, performExport, type ExportDeps, type ExportResource } from '../lib/excelExport'
import { createFetchGate } from '../lib/requestSeq'
import { useAuthStore } from '../store/authStore'

/** Cuanto se queda el aviso de un fallo de exportacion antes de retirarse solo. */
export const EXPORT_NOTICE_MS = 6000

export interface ExcelExport {
  /** Hay un pedido en vuelo: el boton muestra el spinner y no admite otro clic. */
  busy: boolean
  /** Aviso del ultimo fallo (null si no hay), para el `FeedbackBanner` de la pantalla. */
  feedback: Feedback | null
  /**
   * Pide el archivo con estos parametros (los filtros actuales) y lo descarga. `opener` es el boton pulsado: de el sale el
   * lugar, dentro del widget, donde se cuelga el enlace temporal. Devuelve true si se descargo. Nunca lanza.
   */
  run: (params: URLSearchParams, opener: unknown) => Promise<boolean>
}

const deps = (host: ReturnType<typeof downloadHostOf>): ExportDeps => ({
  fetchBlob: (url) => apiClient.getBlob(url),
  save: (blob, fileName) => saveBlobFile(blob, fileName, host),
})

/**
 * Exportar a Excel de una pantalla (ordenes, movimientos del wallet o cuentas). Un solo pedido en vuelo por boton (el gate
 * reutiliza el pedido en curso). Si el usuario cambia de pantalla (se desmonta) o la sesion cambia a mitad, el resultado se
 * descarta sin descargar ni avisar. Los fallos se vuelven un aviso con texto localizado; el backend solo manda `code`.
 */
export function useExcelExport(resource: ExportResource): ExcelExport {
  const { t, locale } = useI18n()
  const userId = useAuthStore((s) => s.userId)
  const [gate] = useState(createFetchGate)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Texto y idioma del momento del fallo: se leen al terminar el pedido, no al pulsar.
  const tRef = useRef(t)
  tRef.current = t
  const localeRef = useRef(locale)
  localeRef.current = locale

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  // Al desmontar o cambiar de sesion: lo que esta en vuelo ya no vale y no queda aviso ni temporizador.
  useEffect(() => () => {
    gate.invalidate()
    clearTimer()
    setBusy(false)
    setFeedback(null)
  }, [gate, clearTimer, userId])

  const run = useCallback((params: URLSearchParams, opener: unknown): Promise<boolean> => {
    const host = downloadHostOf(opener)
    clearTimer()
    setFeedback(null)
    setBusy(true)
    return gate.run(async (isCurrent) => {
      const outcome = await performExport(deps(host), { resource, params, locale: localeRef.current, now: new Date() }, isCurrent)
      if (!isCurrent()) return false
      setBusy(false)
      if (outcome.status === 'failed') {
        setFeedback({ type: exportErrorTone(outcome.key), message: tRef.current(outcome.key) })
        timerRef.current = setTimeout(() => setFeedback(null), EXPORT_NOTICE_MS)
      }
      return outcome.status === 'done'
    })
  }, [gate, clearTimer, resource])

  return { busy, feedback, run }
}

