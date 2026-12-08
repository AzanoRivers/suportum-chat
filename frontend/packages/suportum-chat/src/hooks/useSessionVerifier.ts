import { useEffect, useRef } from 'react'
import { useAuthStore } from '../store/authStore'
import { loseSession } from '../store/sessionNoticeStore'
import { useTheme } from '../providers/ThemeProvider'
import { canApplyAccountTheme, noteAccountTheme, parseAccountTheme, personalThemeVersion } from '../lib/personalTheme'

const RETRY_BASE_MS = 1000
const RETRY_MAX_MS = 10000

/**
 * Watches the auth token and verifies it via GET /api/v1/auth/me.
 * Sets isVerified on success, clears session on 401/403.
 * On network errors or other statuses (backend restarting, 5xx) it keeps the session
 * and retries with backoff until it answers, instead of staying on the loading screen.
 * The same answer carries the account preferences (f46): the personal theme is applied from it (and copied to the local cache),
 * or the cache is cleared when the account has none. A response without `preferences` (old backend) changes nothing.
 */
export function useSessionVerifier(apiUrl: string): void {
  const token = useAuthStore((s) => s.token)
  const { setVerified, clearSession } = useAuthStore()
  const { applyPersonalTheme } = useTheme()
  const applyTheme = useRef(applyPersonalTheme)
  applyTheme.current = applyPersonalTheme

  useEffect(() => {
    if (!token) return

    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const verify = async (attempt: number) => {
      // Version de la eleccion local al pedir: si el usuario guarda un tema mientras esta peticion vuela, la lectura es vieja.
      const startedAt = personalThemeVersion()
      try {
        const res = await fetch(`${apiUrl}/api/v1/auth/me`, {
          headers: { Authorization: `Bearer ${token}` },
          credentials: 'include',
        })
        if (cancelled) return
        if (res.status === 401) {
          loseSession()
          return
        }
        if (res.status === 403) {
          clearSession()
          return
        }
        if (res.ok) {
          const data = await res.json() as { username?: string }
          if (!cancelled) {
            setVerified(data.username)
            // La cuenta manda: su tema personal (o su ausencia) pasa a la cache local. Con un guardado en curso, o uno hecho despues de
            // pedir esta lectura, no se pisa la eleccion (solo se descartan las preferencias, la sesion se verifica igual).
            const account = parseAccountTheme(data)
            if (account && canApplyAccountTheme(startedAt)) {
              noteAccountTheme(account.theme)
              applyTheme.current(account.theme)
            }
          }
          return
        }
      } catch {
        // Network error: keep current state, do not clear session; retry below.
      }
      if (cancelled) return
      const delay = Math.min(RETRY_BASE_MS * 2 ** attempt, RETRY_MAX_MS)
      timer = setTimeout(() => { void verify(attempt + 1) }, delay)
    }

    void verify(0)

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [token]) // eslint-disable-line react-hooks/exhaustive-deps
}
