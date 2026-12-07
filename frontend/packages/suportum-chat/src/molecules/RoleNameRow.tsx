import { translateIn, useI18n, type Locale } from '../i18n'
import { Input } from '../atoms/Input'
import { RoleBadge } from './RoleBadge'
import { fillTemplate } from '../lib/template'
import {
  NO_LOCAL_ROLE_NAMES,
  ROLE_LOCALES,
  ROLE_NAME_MAX,
  counterTone,
  issueKey,
  nameLength,
  roleName,
  type RoleId,
  type RoleNameIssue,
} from '../lib/roleNames'

interface RoleNameRowProps {
  role: RoleId
  /** Lo escrito para este rol en cada idioma. */
  values: Record<Locale, string>
  /** Problema de cada celda del rol (idioma), o null. */
  issues: Record<Locale, RoleNameIssue | null>
  disabled?: boolean
  onChange: (locale: Locale, text: string) => void
}

// Una fila de la matriz de la pantalla de Roles: a la izquierda la insignia del rol (con su nombre por defecto en el idioma activo),
// a la derecha un campo por idioma. Cada campo: placeholder con el nombre por defecto de SU idioma, aria-label "Rol, Idioma", un solo
// contador n/24 (discreto, avisa cerca del limite y marca error al pasarse) y el mensaje de su problema. En movil la fila es una
// tarjeta con los campos apilados y la etiqueta de idioma visible; en escritorio los encabezados de columna hacen de etiqueta.
export function RoleNameRow({ role, values, issues, disabled = false, onChange }: RoleNameRowProps) {
  const { t } = useI18n()
  const max = String(ROLE_NAME_MAX)
  const activeDefault = roleName(role, NO_LOCAL_ROLE_NAMES, t)
  return (
    <div className="role-names__row" role="group" aria-label={activeDefault}>
      <div className="role-names__role">
        <RoleBadge role={role} label={activeDefault} />
      </div>
      {ROLE_LOCALES.map((locale) => {
        const inputId = `settings-role-${role}-${locale}`
        const issue = issues[locale]
        const language = t(`settings.roles.languages.${locale}`)
        const defaultName = roleName(role, NO_LOCAL_ROLE_NAMES, (key) => translateIn(locale, key))
        const length = nameLength(values[locale].trim())
        const tone = counterTone(length)
        const describedBy = issue ? `${inputId}-count ${inputId}-error` : `${inputId}-count`
        return (
          <div key={locale} className="role-names__cell">
            <span className="role-names__cell-label" aria-hidden="true">{language}</span>
            <Input
              id={inputId}
              ariaLabel={fillTemplate(t('settings.roles.cellLabel'), { name: activeDefault, language })}
              value={values[locale]}
              placeholder={defaultName}
              onChange={(e) => onChange(locale, e.target.value)}
              disabled={disabled}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className={issue ? 'field-input--error role-names__input' : 'role-names__input'}
              aria-invalid={issue ? 'true' : 'false'}
              aria-describedby={describedBy}
            />
            <div className="role-names__meta">
              {issue && (
                <p id={`${inputId}-error`} className="role-names__error">
                  {fillTemplate(t(issueKey(issue)), { max })}
                </p>
              )}
              <p
                id={`${inputId}-count`}
                className={['role-names__counter', tone === 'ok' ? '' : `role-names__counter--${tone}`].filter(Boolean).join(' ')}
              >
                {fillTemplate(t('settings.roles.counter'), { n: String(length), max })}
              </p>
            </div>
          </div>
        )
      })}
    </div>
  )
}
