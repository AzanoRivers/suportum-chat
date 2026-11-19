import { useEffect, useId, useState } from 'react'
import { ChevronDown, ListChecks, UserMinus, UserPlus } from 'lucide-react'
import { useI18n } from '../i18n'
import { Collapse } from '../atoms/Collapse'
import { Spinner } from '../atoms/Spinner'
import { StatusPill } from '../atoms/StatusPill'
import { useTickets, type TicketActionResult } from '../hooks/useTickets'
import { actionErrorKey, assignmentAction } from '../lib/ticketActions'
import { useAuthStore } from '../store/authStore'
import { nextStatuses, settableStatuses } from '../lib/machines/ticketMachine'
import type { Ticket } from '../store/ticketStore'
import { useTicketViewStore } from '../store/ticketViewStore'

interface TicketActionsProps {
  ticket: Ticket
  apiUrl: string
  apiKey: string
}

// Pestana plegable "Status Ticket" junto al campo de texto del chat: estado (pildoras por color) y asignacion.
// pending no aparece: lo asigna el servidor al crear y pasa a open con la primera respuesta. Lo que se ofrece
// (estados y asignacion) lo decide la maquina del ticket.
export function TicketActions({ ticket, apiUrl, apiKey }: TicketActionsProps) {
  const { t } = useI18n()
  const panelId = useId()
  const { updateTicketStatus, assignTicket, unassignTicket } = useTickets(apiUrl, apiKey, false)
  const userId = useAuthStore((s) => s.userId)
  const role = useAuthStore((s) => s.role)
  const open = useTicketViewStore((s) => s.actionsOpen)
  const toggleActions = useTicketViewStore((s) => s.toggleActions)
  const [busy, setBusy] = useState(false)
  const [errorCode, setErrorCode] = useState<string | null>(null)

  // Otro ticket, otro aviso.
  useEffect(() => {
    setErrorCode(null)
  }, [ticket.id])

  const action = assignmentAction(ticket, userId, role)
  // Solo los estados a los que la maquina deja pasar desde el actual (el actual se muestra marcado, sin ofrecerlo).
  const reachable = nextStatuses(ticket, { id: userId, role })

  const run = async (fn: (id: string) => Promise<TicketActionResult>) => {
    if (busy) return
    setBusy(true)
    setErrorCode(null)
    const result = await fn(ticket.id)
    setBusy(false)
    if (!result.ok) setErrorCode(result.code)
  }

  return (
    <div className="ticket-actions">
      <button
        type="button"
        className="ticket-actions__tab"
        aria-expanded={open}
        aria-controls={panelId}
        title={open ? t('tickets.actions.hide') : t('tickets.actions.show')}
        onClick={toggleActions}
      >
        <ListChecks size={16} aria-hidden="true" />
        <span className="ticket-actions__label">{t('tickets.actions.panel')}</span>
        <span className={`ticket-actions__current status-accent--${ticket.status}`}>
          <span className="ticket-actions__dot" aria-hidden="true" />
          <span>{t(`tickets.status.${ticket.status}`)}</span>
        </span>
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={['ticket-actions__chevron', open ? 'ticket-actions__chevron--open' : ''].filter(Boolean).join(' ')}
        />
      </button>

      <div id={panelId}>
        <Collapse open={open}>
          <div className="ticket-actions__panel">
            <div className="ticket-actions__section">
              <span className="ticket-actions__heading">{t('tickets.actions.status')}</span>
              <div className="ticket-actions__pills" role="group" aria-label={t('tickets.actions.statusGroup')}>
                {settableStatuses.filter((status) => status === ticket.status || reachable.includes(status)).map((status) => (
                  <StatusPill
                    key={status}
                    status={status}
                    label={t(`tickets.status.${status}`)}
                    active={ticket.status === status}
                    disabled={ticket.status === status}
                    onClick={() => void updateTicketStatus(ticket.id, status)}
                  />
                ))}
              </div>
            </div>

            <div className="ticket-actions__section">
              <span className="ticket-actions__heading">{t('tickets.actions.assignment')}</span>
              <div className="ticket-actions__assign">
                <p className="ticket-actions__assignee" aria-live="polite">
                  {ticket.agent_id
                    ? t('tickets.actions.assignedTo').replace('{name}', ticket.agent_name ?? '')
                    : t('tickets.actions.unassigned')}
                </p>
                {action === 'assign' && (
                  <button type="button" className="ticket-actions__btn" disabled={busy} onClick={() => void run(assignTicket)}>
                    {busy ? <Spinner size="sm" label={t('tickets.actions.assign')} /> : <UserPlus size={16} aria-hidden="true" />}
                    <span>{t('tickets.actions.assign')}</span>
                  </button>
                )}
                {action === 'unassign' && (
                  <button type="button" className="ticket-actions__btn" disabled={busy} onClick={() => void run(unassignTicket)}>
                    {busy ? <Spinner size="sm" label={t('tickets.actions.unassign')} /> : <UserMinus size={16} aria-hidden="true" />}
                    <span>{t('tickets.actions.unassign')}</span>
                  </button>
                )}
              </div>
              {errorCode && (
                <p className="ticket-actions__error" role="alert">
                  {t(actionErrorKey(errorCode))}
                </p>
              )}
            </div>
          </div>
        </Collapse>
      </div>
    </div>
  )
}
