import { useId, type Ref } from 'react'

interface SettingsSwitchProps {
  label: string
  description: string
  checked: boolean
  onChange: () => void
  disabled?: boolean
  /** Mensaje de error bajo el interruptor (vacio no ocupa espacio). */
  error?: string
  /** Ref del boton, para devolver el foco tras un dialogo. */
  buttonRef?: Ref<HTMLButtonElement>
}

// Interruptor accesible (role="switch") con titulo y descripcion. El cambio lo decide quien lo usa: el boton solo avisa.
export function SettingsSwitch({ label, description, checked, onChange, disabled = false, error, buttonRef }: SettingsSwitchProps) {
  const uid = useId()
  return (
    <div className="settings-switch">
      <div className="settings-switch__row">
        <span id={`${uid}-label`} className="settings-switch__label">{label}</span>
        <button
          ref={buttonRef}
          type="button"
          role="switch"
          className="settings-switch__control"
          aria-checked={checked}
          aria-labelledby={`${uid}-label`}
          aria-describedby={`${uid}-desc`}
          disabled={disabled}
          onClick={onChange}
        >
          <span className="settings-switch__thumb" aria-hidden="true" />
        </button>
      </div>
      <p id={`${uid}-desc`} className="settings-field__hint">{description}</p>
      <p className="settings-switch__error" role="alert">{error ?? ''}</p>
    </div>
  )
}
