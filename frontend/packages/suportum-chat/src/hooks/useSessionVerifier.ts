import { useEffect } from 'react'
import { useAuthStore } from '../store/authStore'
import { loseSession } from '../store/sessionNoticeStore'

const RETRY_BASE_MS = 1000
const RETRY_MAX_MS = 10000

/**
 * Watches the auth token and verifies it via GET /api/v1/auth/me.
 * Sets isVerified on success, clears session on 401/403.
 * On network errors or other statuses (backend restarting, 5xx) it keeps the session
 * and retries with backoff until it answers, instead of staying on the loading screen.
 */
export function useSessionVerifier(apiUrl: string): void {
  const token = useAuthStore((s) => s.token)
  const { setVerified, clearSession } = useAuthStore()

  useEffect(() => {
    if (!token) return

    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const verify = async (attempt: number) => {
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
          if (!cancelled) setVerified(data.username)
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
