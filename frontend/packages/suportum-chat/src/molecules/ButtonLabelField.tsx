import { useId } from 'react'
import { MessageCircle } from 'lucide-react'
import { Input } from '../atoms/Input'
import { useI18n } from '../i18n'
import { fillTemplate } from '../lib/template'
import { BUTTON_LABEL_MAX, isLabelOver, labelLength, previewLabel } from '../lib/appearanceUi'

interface ButtonLabelFieldProps {
  id: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}

// Campo de la etiqueta del boton de chat: contador de caracteres (maximo 60) y un chip que muestra el boton con ese texto.
// El contador y el chip se anuncian como descripcion del campo.
export function ButtonLabelField({ id, value, onChange, disabled = false }: ButtonLabelFieldProps) {
  const { t } = useI18n()
  const uid = useId()
  const countId = `${uid}-count`
  const previewId = `${uid}-preview`
  const defaultLabel = t('widget.defaultButtonLabel')
  const shown = previewLabel(value, defaultLabel)
  const over = isLabelOver(value)
  const max = String(BUTTON_LABEL_MAX)

  return (
    <>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={BUTTON_LABEL_MAX}
        placeholder={defaultLabel}
        disabled={disabled}
        autoComplete="off"
        aria-describedby={`${countId} ${previewId}`}
      />
      <p id={countId} className={['settings-counter', over ? 'settings-counter--over' : ''].filter(Boolean).join(' ')}>
        {fillTemplate(t('settings.appearance.labelCounter'), { n: String(labelLength(value)), max })}
      </p>
      <div id={previewId} className="settings-chip-preview" role="group" aria-label={t('settings.appearance.labelPreview')}>
        <span className="settings-chip-preview__title">{t('settings.appearance.labelPreview')}</span>
        <span className="settings-chip-preview__chip">
          <MessageCircle size={14} strokeWidth={2.25} aria-hidden="true" />
          <span className="settings-chip-preview__text">{shown}</span>
        </span>
      </div>
    </>
  )
}
