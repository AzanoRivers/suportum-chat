import { create } from 'zustand'
import { apiClient } from '../lib/api'
import { beginLoad, loadFailed, loadSucceeded } from '../lib/listLoad'
import { createFetchGate } from '../lib/requestSeq'
import { isFinalStatus, type Ticket } from './ticketStore'

// Chats de Soporte del propio usuario (los que el creo), sea cual sea su rol.
// Distinto de ticketStore, que es la vista de gestion del staff con todos los chats.

export interface SupportLimits {
  active: number
  maxActive: number
}

const DEFAULT_MAX_ACTIVE = 3

interface SupportState {
  ownerId: string | null
  chats: Ticket[]
  limits: SupportLimits
  isLoading: boolean
  // hasLoaded: se cargo con exito al menos una vez; failed: el ultimo intento fallo
  hasLoaded: boolean
  failed: boolean
  reset: (ownerId: string | null) => void
  fetchChats: () => Promise<boolean>
  upsertChat: (ticket: Ticket) => void
}

function byRecentActivity(a: Ticket, b: Ticket): number {
  return b.last_message_at.localeCompare(a.last_message_at)
}

const gate = createFetchGate()

export const useSupportStore = create<SupportState>((set) => ({
  ownerId: null,
  chats: [],
  limits: { active: 0, maxActive: DEFAULT_MAX_ACTIVE },
  isLoading: false,
  hasLoaded: false,
  failed: false,

  // Al cambiar de usuario se descarta lo del anterior antes de mostrar nada.
  reset: (ownerId) => {
    gate.invalidate()
    set({
      ownerId,
      chats: [],
      limits: { active: 0, maxActive: DEFAULT_MAX_ACTIVE },
      isLoading: false,
      hasLoaded: false,
      failed: false,
    })
  },

  // Una sola peticion en vuelo; la respuesta de otro usuario (reset) se descarta.
  fetchChats: () =>
    gate.run(async (isCurrent) => {
      // Con datos ya cargados el refresco es silencioso (la lista no parpadea).
      set((s) => beginLoad(s))
      try {
        const data = await apiClient.get<{
          tickets: Ticket[]
          limits: { active: number; max_active: number }
        }>('/api/v1/tickets?mine=true')
        if (!isCurrent()) return false
        set({
          chats: [...data.tickets].sort(byRecentActivity),
          limits: { active: data.limits.active, maxActive: data.limits.max_active },
          ...loadSucceeded(),
        })
        return true
      } catch {
        if (!isCurrent()) return false
        set(loadFailed())
        return false
      }
    }),

  upsertChat: (ticket) =>
    set((s) => {
      const exists = s.chats.some((c) => c.id === ticket.id)
      const next = exists
        ? s.chats.map((c) => (c.id === ticket.id ? ticket : c))
        : [ticket, ...s.chats]
      next.sort(byRecentActivity)
      return {
        chats: next,
        limits: { ...s.limits, active: next.filter((c) => !isFinalStatus(c.status)).length },
      }
    }),
}))
