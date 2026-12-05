import { useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { useI18n } from '../i18n'
import { Button } from '../atoms/Button'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { EstimateInput } from '../molecules/EstimateInput'
import { ExtraDetailsEditor } from '../molecules/ExtraDetailsEditor'
import { FormField } from '../molecules/FormField'
import { useOrderActions } from '../hooks/useOrders'
import { runConfirmAction } from '../lib/confirmDialog'
import { formatChatDate } from '../lib/dateFormat'
import { validateExtraDraft, type ExtraDraftError, type ExtraDraftRow } from '../lib/orderExecution'

interface OrderCreateFormProps {
  onCreated: () => void
  onClose: () => void
  /** Agent o admin: puede fijar la entrega estimada (el client no ve ese control). */
  staff?: boolean
}

export function OrderCreateForm({ onCreated, onClose, staff = false }: OrderCreateFormProps) {
  const { t, locale } = useI18n()
  const { createOrder } = useOrderActions()

  const [type, setType] = useState('')
  const [title, setTitle] = useState('')
  const [details, setDetails] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [estimate, setEstimate] = useState<string | null>(null)
  const [estimateOpen, setEstimateOpen] = useState(false)
  const [extraOpen, setExtraOpen] = useState(false)
  const [rows, setRows] = useState<ExtraDraftRow[]>([])
  const [rowError, setRowError] = useState<{ error: ExtraDraftError; row: number } | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!type.trim() || !title.trim()) return
    const extra = validateExtraDraft(rows)
    if (!extra.ok) {
      setExtraOpen(true)
      setRowError({ error: extra.error, row: extra.row })
      return
    }
    setRowError(null)
    setFeedback(null)
    setIsSubmitting(true)
    const parsedDetails: Record<string, unknown> = details.trim() ? { notes: details.trim() } : {}
    const outcome = await runConfirmAction(() =>
      createOrder({
        type: type.trim(),
        title: title.trim(),
        details: parsedDetails,
        ...(staff && estimate !== null ? { estimated_at: estimate } : {}),
        ...(extra.items.length > 0 ? { extra_details: extra.items } : {}),
      }),
    )
    setIsSubmitting(false)
    if (outcome.ok) {
      onCreated()
      return
    }
    const key = `errors.${outcome.code}`
    const text = t(key)
    setFeedback({ type: 'error', message: text === key ? t('errors.INTERNAL_ERROR') : text })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50">
      <div className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto bg-(--color-bg-surface) rounded-t-lg sm:rounded-lg border border-(--color-border-default) flex flex-col">
        {/* Modal header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-(--color-border-subtle)">
          <span className="text-sm font-medium text-(--color-text-primary)">
            {t('orders.newOrder')}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className={[
              'p-1.5 rounded-sm text-(--color-text-muted) hover:text-(--color-text-primary)',
              'hover:bg-(--color-bg-elevated) transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--color-accent)',
            ].join(' ')}
          >
            <X size={16} />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={(e) => void handleSubmit(e)} className="p-4 space-y-4">
          <FormField
            label={t('orders.form.type')}
            value={type}
            onChange={(e) => setType(e.target.value)}
            required
          />

          <FormField
            label={t('orders.form.title')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />

          {/* Details field: textarea, uses label manually since FormField wraps Input */}
          <div className="flex flex-col gap-1 w-full">
            <label
              htmlFor="order-details"
              className="text-sm font-medium text-(--color-text-secondary)"
            >
              {t('orders.form.details')}
            </label>
            <textarea
              id="order-details"
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              rows={3}
              className={[
                'w-full rounded-sm px-3 py-2 text-base resize-none',
                'bg-(--color-bg-elevated) border border-(--color-border-default)',
                'text-(--color-text-primary) placeholder:text-(--color-text-muted)',
                'focus:outline-none focus:ring-2 focus:ring-(--color-accent) focus:border-(--color-accent)',
                'transition-all',
              ].join(' ')}
            />
          </div>

          {staff && (
            <div className="create-fold">
              <button
                type="button"
                className="create-fold__toggle"
                aria-expanded={estimateOpen}
                onClick={() => setEstimateOpen((o) => !o)}
              >
                <span>{t('orders.estimate.createToggle')}{estimate !== null ? `: ${formatChatDate(estimate, locale)}` : ''}</span>
                <ChevronDown size={16} className={['create-fold__chev', estimateOpen ? 'create-fold__chev--open' : ''].filter(Boolean).join(' ')} aria-hidden="true" />
              </button>
              {estimateOpen && <EstimateInput value={estimate} onPick={setEstimate} disabled={isSubmitting} />}
            </div>
          )}

          <div className="create-fold">
            <button
              type="button"
              className="create-fold__toggle"
              aria-expanded={extraOpen}
              onClick={() => setExtraOpen((o) => !o)}
            >
              <span>{t('orders.extra.createToggle')}{rows.length > 0 ? ` (${rows.length})` : ''}</span>
              <ChevronDown size={16} className={['create-fold__chev', extraOpen ? 'create-fold__chev--open' : ''].filter(Boolean).join(' ')} aria-hidden="true" />
            </button>
            {extraOpen && (
              <>
                <p className="exec-note">{t('orders.extra.hint')}</p>
                <ExtraDetailsEditor rows={rows} onChange={setRows} error={rowError} disabled={isSubmitting} />
              </>
            )}
          </div>

          {feedback && <FeedbackBanner feedback={feedback} />}

          <div className="flex gap-2 justify-end pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={isSubmitting || !type.trim() || !title.trim()}
            >
              {t('orders.form.submit')}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
