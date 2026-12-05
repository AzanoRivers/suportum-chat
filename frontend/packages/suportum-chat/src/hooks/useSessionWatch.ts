import { useCallback, useEffect, useRef } from 'react'
import { useAuthStore } from '../store/authStore'
import { useWidgetStore } from '../store/widgetStore'
import { loseSession, useSessionNoticeStore } from '../store/sessionNoticeStore'
import { enterMaintenance } from '../store/maintenanceStore'
import { getBaseUrl } from '../lib/config'
import { createFetchGate } from '../lib/requestSeq'
import { shouldClearSession } from '../lib/sessionExpiry'
import {
  interpretSessionResponse,
  shouldCheckSession,
  widgetCheckReason,
  type SessionCheckReason,
  type SessionVerdict,
  type WidgetVisibility,
} from '../lib/sessionWatch'

const SESSION_TIMEOUT_MS = 8000

export type CheckSession = (reason: SessionCheckReason) => Promise<SessionVerdict['kind'] | 'skipped'>

async function fetchVerdict(token: string): Promise<SessionVerdict> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), SESSION_TIMEOUT_MS)
  try {
    const res = await fetch(`${getBaseUrl()}/api/v1/auth/session`, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'include',
      signal: controller.signal,
    })
    const body: unknown = await res.json().catch(() => null)
    return interpretSessionResponse(res.status, body)
  } catch {
    return { kind: 'unknown' }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Vigila la sesion sin calcular nada: pregunta al servidor (GET /auth/session) al abrir, maximizar y restaurar el
 * widget, al volver la pestana a visible, y cuando useSocketAuth lo pide (aviso `session:expired` o desconexion por
 * auth). Una sola llamada en vuelo, con separacion minima entre chequeos normales (lib/sessionWatch.ts).
 * Si el servidor renovo, actualiza el token del store. Si dice vencida o revocada, arranca el aviso de expiracion.
 *
 * Tambien cierra la sesion cuando corresponde segun el aviso (lib/sessionExpiry.ts: shouldClearSession).
 * Devuelve la funcion de chequeo para que useSocketAuth reuse la misma puerta y separacion.
 */
export function useSessionWatch(): CheckSession {
  const token = useAuthStore((s) => s.token)
  const phase = useSessionNoticeStore((s) => s.phase)
  const isOpen = useWidgetStore((s) => s.isOpen)
  const isMinimized = useWidgetStore((s) => s.isMinimized)
  const isExpanded = useWidgetStore((s) => s.isExpanded)

  const gate = useRef(createFetchGate())
  const lastCheckAt = useRef<number | null>(null)

  const check = useCallback<CheckSession>(async (reason) => {
    const current = useAuthStore.getState().token
    if (!shouldCheckSession({ hasToken: current !== null, now: Date.now(), lastCheckAt: lastCheckAt.current, reason })) {
      return 'skipped'
    }
    let kind: SessionVerdict['kind'] | 'skipped' = 'skipped'
    await gate.current.run(async (isCurrent) => {
      lastCheckAt.current = Date.now()
      const verdict = await fetchVerdict(current as string)
      // Si la sesion cambio mientras se esperaba (logout, otro usuario) la respuesta ya no aplica.
      if (!isCurrent() || useAuthStore.getState().token !== current) return false
      kind = verdict.kind
      if (verdict.kind === 'renewed') useAuthStore.getState().renewToken(verdict.token)
      else if (verdict.kind === 'expired') loseSession()
      else if (verdict.kind === 'maintenance') enterMaintenance(verdict.message)
      return true
    })
    return kind
  }, [])

  // Abrir, maximizar o restaurar de minimizado
  const prevVisibility = useRef<WidgetVisibility>({ isOpen, isMinimized, isExpanded })
  useEffect(() => {
    const next: WidgetVisibility = { isOpen, isMinimized, isExpanded }
    const reason = widgetCheckReason(prevVisibility.current, next)
    prevVisibility.current = next
    if (reason) void check(reason)
  }, [isOpen, isMinimized, isExpanded, check])

  // La pestana vuelve a ser visible (tambien con el widget minimizado o cerrado: el chat sigue atento)
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check('visible')
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [check])

  // Cierre de sesion al retirarse el aviso, o de inmediato si el widget esta oculto
  useEffect(() => {
    if (shouldClearSession(phase, isOpen && !isMinimized, token !== null)) {
      useAuthStore.getState().clearSession()
    }
  }, [phase, isOpen, isMinimized, token])

  return check
}
