import { useState } from 'react'
import { useI18n } from '../i18n'
import { Button } from '../atoms/Button'

export const SUPPORT_SUBJECT_MAX = 100

interface SupportRequestFormProps {
  onSubmit: (subject: string) => void
  onCancel: () => void
}

// Asunto del chat de Soporte (max 100). El chat se crea despues, al enviar el primer mensaje.
export function SupportRequestForm({ onSubmit, onCancel }: SupportRequestFormProps) {
  const { t } = useI18n()
  const [value, setValue] = useState('')
  const trimmed = value.trim()

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (trimmed) onSubmit(trimmed)
  }

  return (
    <form
      className="support-form"
      onSubmit={handleSubmit}
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel() }}
    >
      <label className="support-form__label" htmlFor="support-subject">
        {t('support.subjectLabel')}
      </label>

      <div className="support-form__field">
        <input
          id="support-subject"
          type="text"
          autoFocus
          autoComplete="off"
          maxLength={SUPPORT_SUBJECT_MAX}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={t('support.subjectPlaceholder')}
          className="support-form__input"
        />
        <span className="support-form__counter">{value.length}/{SUPPORT_SUBJECT_MAX}</span>
      </div>

      <div className="support-form__actions">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={!trimmed}>
          {t('support.startChat')}
        </Button>
      </div>
    </form>
  )
}
