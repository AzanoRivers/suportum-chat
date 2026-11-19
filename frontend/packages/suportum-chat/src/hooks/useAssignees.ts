import { useCallback, useEffect, useRef, useState } from 'react'
import { apiClient } from '../lib/api'
import { useAuthStore } from '../store/authStore'
import type { Assignee, AssigneesStatus } from '../lib/assignees'

export type { AssigneesStatus } from '../lib/assignees'

// Vigencia de la lista: pasada, la siguiente vez que se abre /assign se vuelve a pedir.
export const ASSIGNEES_TTL_MS = 60000

// Cache compartida entre chats: se descarta al cambiar de usuario o de proyecto.
let cache: { key: string; list: Assignee[]; at: number } | null = null

// Admins y agentes a quienes se puede asignar un ticket (GET /api/v1/tickets/assignees, solo admin).
// `request` pide la lista si no hay una vigente; `retry` fuerza la peticion tras un error. Nunca bloquea escribir.
export function useAssignees(enabled: boolean) {
  const [list, setList] = useState<Assignee[]>([])
  const [status, setStatus] = useState<AssigneesStatus>('idle')
  const inFlight = useRef(false)
  const alive = useRef(true)
  const userId = useAuthStore((s) => s.userId)
  const projectId = useAuthStore((s) => s.projectId)
  const key = `${projectId ?? ''}:${userId ?? ''}`

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  const load = useCallback(async (force: boolean): Promise<void> => {
    if (!enabled || inFlight.current) return
    if (!force && cache && cache.key === key && Date.now() - cache.at < ASSIGNEES_TTL_MS) {
      setList(cache.list)
      setStatus('ready')
      return
    }
    inFlight.current = true
    setStatus('loading')
    try {
      const res = await apiClient.get<{ assignees: Assignee[] }>('/api/v1/tickets/assignees')
      cache = { key, list: res.assignees, at: Date.now() }
      if (alive.current) {
        setList(res.assignees)
        setStatus('ready')
      }
    } catch {
      if (alive.current) setStatus('error')
    } finally {
      inFlight.current = false
    }
  }, [enabled, key])

  const request = useCallback(() => { void load(false) }, [load])
  const retry = useCallback(() => { void load(true) }, [load])

  return { list, status, request, retry }
}
