import { useRef, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { useI18n } from '../i18n'
import { Collapse } from '../atoms/Collapse'
import { Spinner } from '../atoms/Spinner'
import { retryOnNetworkError } from '../lib/retry'
import { useVirtualKeyboard } from '../hooks/useVirtualKeyboard'
import type { CreateChatResult } from '../hooks/useSupport'
import { useSupportStore } from '../store/supportStore'
import { isFinalStatus, type Ticket } from '../store/ticketStore'
import { MessageInput } from '../molecules/MessageInput'
import { ComposerNotice } from '../molecules/ComposerNotice'
import { useBanNotice } from '../hooks/useBanState'
import { TicketStatusBadge } from '../molecules/TicketStatusBadge'
import { ChatPanel } from './ChatPanel'

// Clave del borrador del chat de Soporte que aun no existe en el servidor (no hay roomId todavia).
const SUPPORT_DRAFT_KEY = 'draft:support'

export type SupportChatTarget =
  // Aun no existe en el servidor: se crea al enviar el primer mensaje.
  | { kind: 'draft'; title: string }
  | { kind: 'ticket'; id: string }
  // Chat directo entre usuarios (se abre desde la pantalla Usuarios).
  | { kind: 'direct'; id: string; name: string }

interface SupportChatProps {
  target: SupportChatTarget
  apiUrl: string
  apiKey: string
  onClose: () => void
  onCreate: (title: string, firstMessage: string, image?: File) => Promise<CreateChatResult>
  onCreated: (ticket: Ticket) => void
  onBack: () => void
}

function Subheader({ title, status }: { title: string; status?: Ticket['status'] }) {
  return (
    <div className="support-subheader">
      <span className="support-subheader__title" title={title}>{title}</span>
      {status && <TicketStatusBadge status={status} />}
    </div>
  )
}

function DraftChat({
  title, onCreate, onCreated, onBack,
}: Pick<SupportChatProps, 'onCreate' | 'onCreated' | 'onBack'> & { title: string }) {
  const { t } = useI18n()
  useVirtualKeyboard()
  // Crear un chat es enviar su primer mensaje: un usuario bloqueado (/ban) tampoco puede.
  const banNotice = useBanNotice()
  const [isCreating, setIsCreating] = useState(false)
  // Codigo del error del servidor (SUPPORT_LIMIT_REACHED, UPLOAD_TOO_LARGE, ...) o null
  const [error, setError] = useState<string | null>(null)
  // Conserva el ultimo error mientras el aviso se cierra animado (si no, el texto desapareceria antes).
  const lastErrorRef = useRef<string>('INTERNAL_ERROR')
  if (error) lastErrorRef.current = error
  const shownError = error ?? lastErrorRef.current
  // Errores conocidos (imagen muy grande, formato no soportado, ...) muestran su texto; el resto, el generico.
  const translated = t(`errors.${shownError}`)
  const errorMessage = shownError === 'SUPPORT_LIMIT_REACHED'
    ? t('support.limitReached')
    : translated === `errors.${shownError}` ? t('support.createError') : translated

  // Ultimo envio, para que el boton de reintento repita exactamente lo mismo (texto e imagen).
  const lastDraftRef = useRef<{ text: string; image?: File } | null>(null)

  // Devuelve false para que el input conserve el texto y la imagen si no se pudo crear.
  const createWithFirstMessage = async (text: string, image?: File): Promise<boolean> => {
    lastDraftRef.current = { text, image }
    setIsCreating(true)
    setError(null)
    const result = await onCreate(title, text, image)
    setIsCreating(false)
    if (result.ok) {
      onCreated(result.ticket)
      return true
    }
    setError(result.code)
    return false
  }

  // Sin red no hay nada que corregir: el aviso reintenta hasta 3 veces en 3 s (igual que el login) con loader.
  const retryCreate = async () => {
    const draft = lastDraftRef.current
    if (!draft || isCreating) return
    setIsCreating(true)
    const result = await retryOnNetworkError(
      () => onCreate(title, draft.text, draft.image),
      (r) => !r.ok && r.code === 'NETWORK_ERROR',
    )
    setIsCreating(false)
    if (result.ok) {
      onCreated(result.ticket)
      return
    }
    // Aviso nuevo aunque el codigo sea el mismo: se cierra y vuelve a abrir
    setError(null)
    requestAnimationFrame(() => setError(result.code))
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <Subheader title={title} />
      <div className="flex-1 min-h-0 overflow-hidden">
        <div className="chat-panel">
          <div className="msg-list support-draft__body">
            <p className="support-draft__hint">{t('support.draftHint')}</p>
          </div>

          <Collapse open={error !== null}>
            <div className="support-notice support-notice--error" role="alert">
              <AlertCircle size={14} className="support-notice__icon" />
              <span>{errorMessage}</span>
              {shownError === 'SUPPORT_LIMIT_REACHED' && (
                <button type="button" className="support-notice__action" onClick={onBack}>
                  {t('common.back')}
                </button>
              )}
              {shownError === 'NETWORK_ERROR' && (
                <button
                  type="button"
                  className="support-notice__action"
                  onClick={() => { void retryCreate() }}
                  disabled={isCreating}
                  aria-label={t('common.retry')}
                >
                  {isCreating ? <Spinner size="sm" label={t('common.retry')} /> : t('common.retry')}
                </button>
              )}
            </div>
          </Collapse>

          {banNotice ? (
            <ComposerNotice text={banNotice} />
          ) : (
            <MessageInput
              roomId={SUPPORT_DRAFT_KEY}
              onSend={(text) => createWithFirstMessage(text)}
              onSendImage={(file, caption) => createWithFirstMessage(caption ?? '', file)}
              onTyping={() => {}}
              disabled={isCreating}
            />
          )}
        </div>
      </div>
    </div>
  )
}

function TicketChat({
  chatId, apiUrl, apiKey, onClose,
}: Pick<SupportChatProps, 'apiUrl' | 'apiKey' | 'onClose'> & { chatId: string }) {
  const { t } = useI18n()
  const chat = useSupportStore((s) => s.chats.find((c) => c.id === chatId))

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <Subheader title={chat?.title ?? ''} status={chat?.status} />
      <div className="flex-1 min-h-0 overflow-hidden">
        <ChatPanel
          roomId={`ticket:${chatId}`}
          roomName={chat?.title ?? ''}
          apiUrl={apiUrl}
          apiKey={apiKey}
          onClose={onClose}
          hideHeader
          composerNotice={chat && isFinalStatus(chat.status) ? t('support.closedNotice') : undefined}
        />
      </div>
    </div>
  )
}

export function SupportChat({ target, apiUrl, apiKey, onClose, onCreate, onCreated, onBack }: SupportChatProps) {
  if (target.kind === 'draft') {
    return <DraftChat title={target.title} onCreate={onCreate} onCreated={onCreated} onBack={onBack} />
  }

  if (target.kind === 'ticket') {
    return <TicketChat chatId={target.id} apiUrl={apiUrl} apiKey={apiKey} onClose={onClose} />
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <Subheader title={target.name} />
      <div className="flex-1 min-h-0 overflow-hidden">
        <ChatPanel
          roomId={target.id}
          roomName={target.name}
          apiUrl={apiUrl}
          apiKey={apiKey}
          onClose={onClose}
          hideHeader
        />
      </div>
    </div>
  )
}
