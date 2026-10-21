import { useRef, useState } from 'react'
import { Info, MessageCircle, Plus } from 'lucide-react'
import { useI18n } from '../i18n'
import { Collapse } from '../atoms/Collapse'
import { Spinner } from '../atoms/Spinner'
import { SupportChatCard } from '../molecules/SupportChatCard'
import { SupportRequestForm } from '../molecules/SupportRequestForm'
import type { SupportLimits } from '../store/supportStore'
import type { Ticket } from '../store/ticketStore'

interface SupportHomeProps {
  chats: Ticket[]
  limits: SupportLimits
  canCreate: boolean
  isLoading: boolean
  hasLoaded: boolean
  onOpenChat: (chatId: string) => void
  onStartRequest: (subject: string) => void
}

export function SupportHome({
  chats, limits, canCreate, isLoading, hasLoaded, onOpenChat, onStartRequest,
}: SupportHomeProps) {
  const { t } = useI18n()
  const [showForm, setShowForm] = useState(false)
  // Cambia al abrir: el formulario se remonta (campo vacio y con foco) en cada apertura.
  const [formKey, setFormKey] = useState(0)
  const ctaRef = useRef<HTMLButtonElement>(null)

  const openForm = () => {
    setFormKey((k) => k + 1)
    setShowForm(true)
  }

  // Al cancelar el foco vuelve al boton (el formulario queda inert y lo pierde).
  const closeForm = () => {
    setShowForm(false)
    requestAnimationFrame(() => ctaRef.current?.focus({ preventScroll: true }))
  }

  const handleSubmit = (subject: string) => {
    setShowForm(false)
    onStartRequest(subject)
  }

  // Primera carga: todavia no se sabe si hay chats.
  // (Cada estado lleva su key: al cambiar de uno a otro se remonta y entra con fundido.)
  if (!hasLoaded && isLoading) {
    return (
      <div key="loading" className="support-center support-fade">
        <Spinner size="md" />
      </div>
    )
  }

  if (chats.length === 0) {
    return (
      <div key="empty" className="support-center support-fade">
        <MessageCircle size={32} className="support-empty__icon" />
        <p className="support-empty__title">{t('support.emptyTitle')}</p>
        <p className="support-empty__text">{t('support.emptyText')}</p>

        {/* Boton y formulario comparten celda y se funden entre si: el tamano nunca cambia, asi el
            resto del contenido (centrado) no se mueve mientras uno aparece y el otro se va. */}
        <div className="support-swap">
          <div
            className={['support-swap__item', 'support-swap__item--cta', !showForm ? 'is-active' : ''].filter(Boolean).join(' ')}
            inert={showForm}
          >
            <button ref={ctaRef} type="button" className="support-cta" onClick={openForm}>
              {t('support.requestSupport')}
            </button>
          </div>
          <div
            className={['support-swap__item', showForm ? 'is-active' : ''].filter(Boolean).join(' ')}
            inert={!showForm}
          >
            <div className="support-form-wrap">
              <SupportRequestForm key={formKey} onSubmit={handleSubmit} onCancel={closeForm} />
            </div>
          </div>
        </div>
      </div>
    )
  }

  const quota = t('support.quota')
    .replace('{n}', String(limits.active))
    .replace('{max}', String(limits.maxActive))

  return (
    <div key="list" className="support-home support-fade">
      <div className="support-header">
        <div className="support-quota" title={quota}>
          <span className="support-pips" aria-hidden="true">
            {Array.from({ length: limits.maxActive }, (_, i) => (
              <span
                key={i}
                className={['support-pip', i < limits.active ? 'support-pip--on' : ''].filter(Boolean).join(' ')}
              />
            ))}
          </span>
          <span className="support-quota__text">{quota}</span>
        </div>

        <button
          type="button"
          className={['support-new-btn', showForm ? 'support-new-btn--active' : ''].filter(Boolean).join(' ')}
          disabled={!canCreate}
          onClick={() => (showForm ? setShowForm(false) : openForm())}
          aria-label={t('support.requestSupport')}
        >
          <Plus size={14} className="support-new-btn__icon" />
          {t('support.newChat')}
        </button>
      </div>

      <Collapse open={!canCreate}>
        <div className="support-notice" role="status">
          <Info size={14} className="support-notice__icon" />
          <span>{t('support.limitNotice').replace('{max}', String(limits.maxActive))}</span>
        </div>
      </Collapse>

      <Collapse open={showForm && canCreate}>
        <div className="support-form-wrap support-form-wrap--inline">
          <SupportRequestForm key={formKey} onSubmit={handleSubmit} onCancel={() => setShowForm(false)} />
        </div>
      </Collapse>

      <div className="support-list smooth-scroll">
        {chats.map((chat, index) => (
          <SupportChatCard key={chat.id} chat={chat} index={index} onClick={() => onOpenChat(chat.id)} />
        ))}
      </div>
    </div>
  )
}
