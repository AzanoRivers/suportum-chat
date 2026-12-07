import { useId } from 'react'
import { Info } from 'lucide-react'
import { translateIn, useI18n, type Locale } from '../i18n'
import { Input } from '../atoms/Input'
import { fillTemplate } from '../lib/template'
import { ROLE_LOCALES } from '../lib/roleNames'
import {
  HOME_TITLE_LIMIT,
  homeTitleIssueKey,
  homeTitleLength,
  homeTitleTone,
  type HomeTitleDraft,
  type HomeTitleIssue,
} from '../lib/homeTitle'

interface HomeTitleFieldProps {
  /** Lo escrito en cada idioma. */
  values: HomeTitleDraft
  /** Problema de cada entrada segun la validacion del cliente, o null. */
  issues: Record<Locale, HomeTitleIssue | null>
  /** El servidor rechazo (HOME_TITLE_INVALID) el texto de este idioma. */
  serverInvalid: Record<Locale, boolean>
  disabled?: boolean
  onChange: (locale: Locale, text: string) => void
}

// Titulo del inicio (f44): una entrada compacta por idioma (es y en), lado a lado desde 640 px y apiladas en movil, con el nombre del
// idioma visible. Cada entrada: placeholder con el texto por defecto de SU idioma (vacio = por defecto), contador n/30 que avisa cerca del
// limite, y el mensaje de su problema con aria-invalid. Reutiliza el contador y el mensaje de error de los nombres de rol (f39).
export function HomeTitleField({ values, issues, serverInvalid, disabled = false, onChange }: HomeTitleFieldProps) {
  const { t } = useI18n()
  const uid = useId()
  const title = t('settings.homeTitle')
  const max = String(HOME_TITLE_LIMIT)
  return (
    <>
      <div className="home-title__grid" role="group" aria-label={title}>
        {ROLE_LOCALES.map((locale) => {
          const inputId = `${uid}-${locale}`
          const issue = issues[locale]
          const invalid = issue !== null || serverInvalid[locale]
          const message = issue ? fillTemplate(t(homeTitleIssueKey(issue)), { max }) : t('errors.HOME_TITLE_INVALID')
          const language = t(`settings.languages.${locale}`)
          const tone = homeTitleTone(values[locale])
          const describedBy = invalid ? `${inputId}-count ${inputId}-error` : `${inputId}-count`
          return (
            <div key={locale} className="home-title__cell">
              <span className="home-title__lang" aria-hidden="true">{language}</span>
              <Input
                id={inputId}
                ariaLabel={fillTemplate(t('settings.appearance.homeTitle.cell'), { title, language })}
                value={values[locale]}
                placeholder={translateIn(locale, 'widget.support')}
                onChange={(e) => onChange(locale, e.target.value)}
                maxLength={HOME_TITLE_LIMIT}
                disabled={disabled}
                autoComplete="off"
                spellCheck={false}
                className={invalid ? 'field-input--error' : ''}
                aria-invalid={invalid ? 'true' : 'false'}
                aria-describedby={describedBy}
              />
              <div className="role-names__meta">
                {invalid && <p id={`${inputId}-error`} className="role-names__error">{message}</p>}
                <p
                  id={`${inputId}-count`}
                  className={['role-names__counter', tone === 'ok' ? '' : `role-names__counter--${tone}`].filter(Boolean).join(' ')}
                >
                  {fillTemplate(t('settings.appearance.labelCounter'), { n: String(homeTitleLength(values[locale])), max })}
                </p>
              </div>
            </div>
          )
        })}
      </div>
      <p className="settings-field__hint home-title__hint">
        <Info size={14} strokeWidth={2} aria-hidden="true" />
        <span>{t('settings.appearance.homeTitle.hint')}</span>
      </p>
    </>
  )
}
