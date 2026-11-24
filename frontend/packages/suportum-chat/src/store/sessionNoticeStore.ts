import { create } from 'zustand'
import { useAuthStore } from './authStore'
import { nextNoticePhase, type NoticeEvent, type NoticePhase } from '../lib/sessionExpiry'

interface SessionNoticeState {
  phase: NoticePhase
  dispatch: (event: NoticeEvent) => void
}

/** Fase del aviso de sesion vencida (maquina pura en lib/sessionExpiry.ts). Vive aqui para sobrevivir a un widget cerrado. */
export const useSessionNoticeStore = create<SessionNoticeState>((set) => ({
  phase: 'idle',
  dispatch: (event) => set((s) => {
    const phase = nextNoticePhase(s.phase, event)
    return phase === s.phase ? s : { phase }
  }),
}))

/**
 * Punto unico para "la sesion se perdio por decision del servidor" (token vencido o revocado, desconexion por auth,
 * 401 sin renovacion). Arranca el aviso animado en lugar de cerrar la sesion de golpe: la sesion se cierra cuando el
 * usuario pulsa Ok y el aviso empieza a retirarse (hooks/useSessionWatch). Sin sesion activa no hay nada que avisar.
 */
export function loseSession(): void {
  if (!useAuthStore.getState().token) return
  useSessionNoticeStore.getState().dispatch('expire')
}
