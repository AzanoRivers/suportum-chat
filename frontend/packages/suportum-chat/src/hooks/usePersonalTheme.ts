import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiClient, ApiError } from '../lib/api'
import { createDebouncedSaver } from '../lib/debouncedSaver'
import { PREFERENCE_SAVE_DEBOUNCE_MS, savePersonalTheme, type ThemeChangeMode } from '../lib/personalTheme'
import { useTheme } from '../providers/ThemeProvider'
import type { ThemeId } from '../lib/themes'

const PREFERENCES_PATH = '/api/v1/auth/me/preferences'

async function sendAccountTheme(value: ThemeId | null): Promise<{ ok: true } | { ok: false; code: string }> {
  try {
    await apiClient.patch<unknown>(PREFERENCES_PATH, { theme: value })
    return { ok: true }
  } catch (err) {
    return { ok: false, code: err instanceof ApiError ? err.code : 'NETWORK_ERROR' }
  }
}

/**
 * Tema personal del usuario de la sesion (cualquier rol). Elegir lo aplica al instante y lo copia a la cache local; el guardado en la
 * cuenta (`PATCH /auth/me/preferences`, sin boton Guardar) depende de como se eligio: un clic o toque (`commit`) guarda sin esperar,
 * y las flechas (`preview`) solo muestran el tema y guardan el ULTIMO tras 400 ms sin otra flecha (barrer los temas no gasta el limite de
 * guardados). El guardado pendiente se envia al desmontar (cambiar de pantalla no pierde la eleccion). Si el servidor falla, vuelve al
 * tema anterior y `error` trae el codigo (el texto lo resuelve quien lo muestra con i18n). `reset` borra la eleccion personal de la
 * cuenta y de la cache: rige el tema del proyecto. Nunca lanza.
 */
export function usePersonalTheme(): {
  personal: ThemeId | null
  choose: (theme: ThemeId, mode?: ThemeChangeMode) => void
  reset: () => void
  error: string | null
} {
  const { personalTheme, applyPersonalTheme } = useTheme()
  const [error, setError] = useState<string | null>(null)
  const current = useRef(personalTheme)
  current.current = personalTheme
  const apply = useRef(applyPersonalTheme)
  apply.current = applyPersonalTheme
  const mounted = useRef(true)
  // Tema personal que habia antes de la primera vista previa de una tanda de flechas (a el vuelve un guardado fallido, y si la tanda
  // termina en el mismo tema no se guarda nada). `undefined` si no hay tanda.
  const baseline = useRef<ThemeId | null | undefined>(undefined)

  const persist = useCallback(async (next: ThemeId | null) => {
    const base = baseline.current
    baseline.current = undefined
    apply.current(next)
    // La tanda termino donde empezo: la cuenta ya tiene ese valor, no hay nada que guardar.
    if (base !== undefined && next === base) return
    if (mounted.current) setError(null)
    const result = await savePersonalTheme(next, base !== undefined ? base : current.current, (value) => apply.current(value), sendAccountTheme)
    if (!result.ok && result.reverted && mounted.current) setError(result.code)
  }, [])

  const saver = useMemo(() => createDebouncedSaver<ThemeId>((theme) => { void persist(theme) }, PREFERENCE_SAVE_DEBOUNCE_MS), [persist])

  // Al desmontar (otra pantalla, cerrar el widget) se envia la ultima eleccion pendiente: no se pierde. StrictMode: el simulado no tiene nada pendiente.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      saver.flush()
    }
  }, [saver])

  const choose = useCallback((theme: ThemeId, mode: ThemeChangeMode = 'commit') => {
    if (mode === 'preview') {
      if (baseline.current === undefined) baseline.current = current.current
      apply.current(theme)
      current.current = theme
      saver.schedule(theme)
      return
    }
    saver.cancel()
    if (baseline.current === undefined && theme === current.current) return
    if (baseline.current === undefined) baseline.current = current.current
    void persist(theme)
  }, [persist, saver])

  const reset = useCallback(() => {
    saver.cancel()
    if (baseline.current === undefined && current.current === null) return
    if (baseline.current === undefined) baseline.current = current.current
    void persist(null)
  }, [persist, saver])

  return { personal: personalTheme, choose, reset, error }
}
