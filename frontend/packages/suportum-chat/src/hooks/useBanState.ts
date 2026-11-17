import { useEffect } from 'react'
import { useAuthStore } from '../store/authStore'
import { useWidgetStore } from '../store/widgetStore'
import { useBanStore } from '../store/banStore'
import { getSocket } from '../lib/socket'
import { formatNumericDateTime } from '../lib/dateFormat'
import { useI18n } from '../i18n'

// setTimeout no admite esperas mayores a 2^31 ms (~24 dias): se reintenta por tramos.
const MAX_TIMER_MS = 2_147_483_647

interface BanEvent {
  banned?: boolean
  until?: string | null
}

/**
 * Mantiene el estado de bloqueo del usuario (banStore) sincronizado con el servidor mientras el widget
 * esta abierto o minimizado, como useMessageAlert: pide `ban:state` al conectar, escucha `user:ban`
 * (un admin lo bloquea o desbloquea en vivo) y vuelve a pedirlo si el servidor responde USER_BANNED
 * a un envio. Cuando el bloqueo tiene fecha de vencimiento, libera la interfaz al llegar esa fecha.
 */
export function useBanState(apiKey: string): void {
  const token = useAuthStore((s) => s.token)
  const isVerified = useAuthStore((s) => s.isVerified)
  const isOpen = useWidgetStore((s) => s.isOpen)
  const banned = useBanStore((s) => s.banned)
  const until = useBanStore((s) => s.until)

  useEffect(() => {
    if (!token || !apiKey || !isVerified || !isOpen) return
    const socket = getSocket(token, apiKey)
    const sync = () => { socket.emit('ban:state', {}) }
    const onBan = (data: BanEvent) => {
      useBanStore.getState().setBan(Boolean(data?.banned), data?.until ?? null)
    }
    const onError = (data: { code?: string }) => {
      if (data?.code === 'USER_BANNED') sync()
    }
    socket.on('user:ban', onBan)
    socket.on('error', onError)
    socket.on('connect', sync)
    if (socket.connected) sync()
    return () => {
      socket.off('user:ban', onBan)
      socket.off('error', onError)
      socket.off('connect', sync)
    }
  }, [token, apiKey, isVerified, isOpen])

  // Bloqueo temporal: al vencer, el campo de texto vuelve solo, sin recargar.
  useEffect(() => {
    if (!banned || !until) return
    const expiresAt = Date.parse(until)
    if (Number.isNaN(expiresAt)) return
    let timer: ReturnType<typeof setTimeout>
    const wait = () => {
      const remaining = expiresAt - Date.now()
      if (remaining <= 0) {
        useBanStore.getState().setBan(false, null)
        return
      }
      timer = setTimeout(wait, Math.min(remaining, MAX_TIMER_MS))
    }
    wait()
    return () => clearTimeout(timer)
  }, [banned, until])
}

/** Texto del aviso que reemplaza al campo de texto cuando el usuario esta bloqueado, o null si no lo esta. */
export function useBanNotice(): string | null {
  const { t } = useI18n()
  const banned = useBanStore((s) => s.banned)
  const until = useBanStore((s) => s.until)
  if (!banned) return null
  return until
    ? t('chat.bannedUntilNotice').replace('{date}', formatNumericDateTime(until))
    : t('chat.bannedNotice')
}
