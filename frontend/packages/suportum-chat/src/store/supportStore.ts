import { create } from 'zustand'
import { apiClient } from '../lib/api'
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

export const useSupportStore = create<SupportState>((set) => ({
  ownerId: null,
  chats: [],
  limits: { active: 0, maxActive: DEFAULT_MAX_ACTIVE },
  isLoading: false,
  hasLoaded: false,
  failed: false,

  // Al cambiar de usuario se descarta lo del anterior antes de mostrar nada.
  reset: (ownerId) =>
    set({
      ownerId,
      chats: [],
      limits: { active: 0, maxActive: DEFAULT_MAX_ACTIVE },
      isLoading: false,
      hasLoaded: false,
      failed: false,
    }),

  fetchChats: async () => {
    set({ isLoading: true })
    try {
      const data = await apiClient.get<{
        tickets: Ticket[]
        limits: { active: number; max_active: number }
      }>('/api/v1/tickets?mine=true')
      set({
        chats: [...data.tickets].sort(byRecentActivity),
        limits: { active: data.limits.active, maxActive: data.limits.max_active },
        isLoading: false,
        hasLoaded: true,
        failed: false,
      })
      return true
    } catch {
      set({ isLoading: false, failed: true })
      return false
    }
  },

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
