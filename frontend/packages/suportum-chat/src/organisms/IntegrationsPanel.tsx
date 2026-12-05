import { useCallback, useMemo, useRef, useState, type FormEvent } from 'react'
import { ChevronDown, KeyRound, Plus, Trash2 } from 'lucide-react'
import { useI18n } from '../i18n'
import { Collapse } from '../atoms/Collapse'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { Input } from '../atoms/Input'
import { Spinner } from '../atoms/Spinner'
import { ConfirmDialog } from '../molecules/ConfirmDialog'
import { CopyField } from '../molecules/CopyField'
import { ServerKeyDialog } from './ServerKeyDialog'
import { useServerKeys } from '../hooks/useServerKeys'
import { activeElementOf } from '../lib/domScope'
import { fillName } from '../lib/confirmDialog'
import { formatChatDate } from '../lib/dateFormat'
import { buildCurlExample, buildInstallSnippet, ORDER_INTAKE_DOC_PATH } from '../lib/integrationSnippets'
import { relativeTime } from '../lib/relativeTime'
import {
  MAX_SERVER_KEYS,
  canCreateKey,
  formatKeyPrefix,
  isRevoked,
  sortServerKeys,
  validateKeyForm,
  type ServerKey,
} from '../lib/serverKeys'
import { useAuthStore } from '../store/authStore'

interface IntegrationsPanelProps {
  apiUrl: string
  /** Clave publica del proyecto (`sproj_...`): identifica el proyecto en el navegador, no es un secreto. */
  publicKey: string
}

// Panel "Integraciones" de Ajustes, solo admin: clave publica con su fragmento de instalacion y claves de servidor
// (crear, listar, revocar). Defensa en profundidad: sin el rol admin no monta nada ni pide nada al servidor.
// La clave de servidor completa solo existe en el estado local de este panel mientras el dialogo de una sola vista esta
// abierto; no pasa por el store ni por el almacenamiento y la UI jamas llama al endpoint de ingreso de ordenes.
export function IntegrationsPanel(props: IntegrationsPanelProps) {
  const role = useAuthStore((s) => s.role)
  if (role !== 'admin') return null
  return <IntegrationsContent {...props} />
}

function IntegrationsContent({ apiUrl, publicKey }: IntegrationsPanelProps) {
  const { t, locale } = useI18n()
  const { keys, isLoading, hasLoaded, failed, reload, create, revoke } = useServerKeys(apiUrl)
  const [formOpen, setFormOpen] = useState(false)
  const [label, setLabel] = useState('')
  const [ips, setIps] = useState('')
  const [busy, setBusy] = useState(false)
  const [formFeedback, setFormFeedback] = useState<Feedback | null>(null)
  // Clave en claro: solo estado local, hasta que el dialogo termina de cerrarse.
  const [created, setCreated] = useState<{ secret: string; opener: HTMLElement | null } | null>(null)
  const [pendingRevoke, setPendingRevoke] = useState<{ key: ServerKey; opener: HTMLElement | null } | null>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const createBtnRef = useRef<HTMLButtonElement>(null)

  const sorted = useMemo(() => sortServerKeys(keys), [keys])
  const canCreate = canCreateKey(keys)

  const errorText = useCallback((code: string): string => {
    const key = `errors.${code}`
    const text = t(key)
    return text === key ? t('errors.INTERNAL_ERROR') : text
  }, [t])

  const loadFeedback = useMemo<Feedback | null>(
    () => (failed
      ? { type: 'error', message: t('integrations.keys.error'), action: { label: t('integrations.keys.retry'), onClick: () => { void reload() } } }
      : null),
    [failed, t, reload],
  )

  const closeForm = () => {
    setFormOpen(false)
    setLabel('')
    setIps('')
    setFormFeedback(null)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const checked = validateKeyForm(label, ips)
    if (!checked.ok) {
      setFormFeedback({ type: 'error', message: t(`integrations.validation.${checked.code}`) })
      return
    }
    setFormFeedback(null)
    setBusy(true)
    const result = await create(checked.label, checked.allowedIps)
    setBusy(false)
    if (!result.ok) {
      setFormFeedback({ type: 'error', message: errorText(result.code) })
      return
    }
    closeForm()
    setCreated({ secret: result.secret, opener: createBtnRef.current })
  }

  const requestRevoke = (key: ServerKey) => {
    const active = activeElementOf(rootRef.current)
    setPendingRevoke({ key, opener: active instanceof HTMLElement ? active : null })
  }
  const confirmRevoke = useCallback(
    () => (pendingRevoke ? revoke(pendingRevoke.key.id) : Promise.resolve({ ok: true as const })),
    [pendingRevoke, revoke],
  )
  const closeRevoke = useCallback(() => setPendingRevoke(null), [])
  const revokeFallbackFocus = useCallback((): HTMLElement | null => createBtnRef.current, [])
  // La clave se suelta de la memoria al terminar la salida del dialogo.
  const closeCreated = useCallback(() => setCreated(null), [])

  const lastUsed = (key: ServerKey): string => (key.lastUsedAt ? relativeTime(key.lastUsedAt, t) : t('integrations.keys.neverUsed'))

  return (
    <div ref={rootRef} className="integrations">
      <h2 className="integrations__title">{t('integrations.title')}</h2>
      <p className="integrations__intro">{t('integrations.intro')}</p>

      <section className="integrations__section">
        <h3 className="integrations__label">{t('integrations.public.title')}</h3>
        <CopyField value={publicKey} label={t('integrations.public.copyKey')} copiedLabel={t('integrations.public.copied')} />
        <p className="integrations__note">{t('integrations.public.note')}</p>
        <h4 className="integrations__sublabel">{t('integrations.public.installTitle')}</h4>
        <p className="integrations__note">{t('integrations.public.installHint')}</p>
        <CopyField
          multiline
          value={buildInstallSnippet(publicKey, apiUrl)}
          label={t('integrations.public.copyInstall')}
          copiedLabel={t('integrations.public.copied')}
        />
      </section>

      <section className="integrations__section">
        <div className="integrations__head">
          <h3 className="integrations__label">{t('integrations.keys.title')}</h3>
          <button
            ref={createBtnRef}
            type="button"
            className="integrations__btn integrations__btn--primary"
            disabled={!canCreate || formOpen}
            aria-expanded={formOpen}
            onClick={() => setFormOpen(true)}
          >
            <Plus size={16} aria-hidden="true" />
            <span>{t('integrations.keys.create')}</span>
          </button>
        </div>
        <p className="integrations__note">{t('integrations.keys.hint')}</p>
        {!canCreate && (
          <p className="integrations__note integrations__note--warn">
            {t('integrations.keys.limit').replace('{max}', String(MAX_SERVER_KEYS))}
          </p>
        )}

        <Collapse open={formOpen}>
          <form className="integrations__form" onSubmit={(e) => { void submit(e) }} noValidate>
            <div className="integrations__field">
              <label className="integrations__field-label" htmlFor="integrations-key-label">{t('integrations.form.label')}</label>
              <Input
                id="integrations-key-label"
                value={label}
                onChange={(e) => { setLabel(e.target.value); setFormFeedback(null) }}
                placeholder={t('integrations.form.labelPlaceholder')}
                disabled={busy}
                maxLength={120}
                autoComplete="off"
              />
            </div>
            <div className="integrations__field">
              <label className="integrations__field-label" htmlFor="integrations-key-ips">{t('integrations.form.ips')}</label>
              <Input
                id="integrations-key-ips"
                value={ips}
                onChange={(e) => { setIps(e.target.value); setFormFeedback(null) }}
                placeholder={t('integrations.form.ipsPlaceholder')}
                disabled={busy}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
              />
              <span className="integrations__hint">{t('integrations.form.ipsHint')}</span>
            </div>
            <FeedbackBanner feedback={formFeedback} effect="none" />
            <div className="integrations__actions">
              <button type="button" className="integrations__btn" disabled={busy} onClick={closeForm}>
                {t('integrations.form.cancel')}
              </button>
              <button type="submit" className="integrations__btn integrations__btn--primary" disabled={busy}>
                {busy ? <Spinner size="sm" label={t('common.loading')} /> : t('integrations.form.submit')}
              </button>
            </div>
          </form>
        </Collapse>

        <FeedbackBanner feedback={loadFeedback} effect="none" />

        {isLoading && !hasLoaded && (
          <div className="integrations__state"><Spinner size="md" /></div>
        )}

        {hasLoaded && sorted.length === 0 && (
          <div className="integrations__state">
            <KeyRound size={28} strokeWidth={1.5} aria-hidden="true" />
            <span>{t('integrations.keys.empty')}</span>
          </div>
        )}

        {sorted.length > 0 && (
          <ul className="server-keys">
            {sorted.map((key) => {
              const revoked = isRevoked(key)
              return (
                <li key={key.id} className={['server-key', revoked ? 'server-key--revoked' : ''].filter(Boolean).join(' ')}>
                  <div className="server-key__top">
                    <span className="server-key__label" title={key.label}>{key.label}</span>
                    <span className={['server-key__state', revoked ? 'server-key__state--revoked' : ''].filter(Boolean).join(' ')}>
                      {t(revoked ? 'integrations.keys.revoked' : 'integrations.keys.active')}
                    </span>
                  </div>
                  <code className="server-key__prefix">{formatKeyPrefix(key.keyPrefix)}</code>
                  <dl className="server-key__meta">
                    <div className="server-key__row">
                      <dt>{t('integrations.keys.createdOn')}</dt>
                      <dd>{key.createdAt ? formatChatDate(key.createdAt, locale) : ''}</dd>
                    </div>
                    <div className="server-key__row">
                      <dt>{t('integrations.keys.lastUsed')}</dt>
                      <dd>{lastUsed(key)}</dd>
                    </div>
                    <div className="server-key__row">
                      <dt>{t('integrations.keys.ips')}</dt>
                      <dd className="server-key__ips">
                        {key.allowedIps.length > 0 ? key.allowedIps.join(', ') : t('integrations.keys.anyIp')}
                      </dd>
                    </div>
                  </dl>
                  {!revoked && (
                    <button
                      type="button"
                      className="integrations__btn integrations__btn--danger"
                      aria-label={t('integrations.keys.revokeNamed').replace('{name}', key.label)}
                      onClick={() => requestRevoke(key)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>{t('integrations.keys.revoke')}</span>
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="integrations__section">
        <button
          type="button"
          className="integrations__toggle"
          aria-expanded={helpOpen}
          onClick={() => setHelpOpen((o) => !o)}
        >
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={['integrations__chevron', helpOpen ? 'integrations__chevron--open' : ''].filter(Boolean).join(' ')}
          />
          <span>{t('integrations.help.title')}</span>
        </button>
        <Collapse open={helpOpen}>
          <div className="integrations__help">
            <p className="integrations__note">{t('integrations.help.body')}</p>
            <p className="integrations__note">{t('integrations.help.required')}</p>
            <CopyField
              multiline
              value={buildCurlExample(apiUrl)}
              label={t('integrations.help.copyExample')}
              copiedLabel={t('integrations.public.copied')}
            />
            <p className="integrations__note">{t('integrations.help.guide').replace('{path}', ORDER_INTAKE_DOC_PATH)}</p>
          </div>
        </Collapse>
      </section>

      {created && (
        <ServerKeyDialog secret={created.secret} returnFocusTo={created.opener} onClosed={closeCreated} />
      )}

      {pendingRevoke && (
        <ConfirmDialog
          title={t('integrations.revokeDialog.title')}
          description={fillName(t('integrations.revokeDialog.body'), pendingRevoke.key.label, t('integrations.revokeDialog.someone'))}
          confirmLabel={t('integrations.revokeDialog.confirm')}
          cancelLabel={t('integrations.revokeDialog.cancel')}
          busyLabel={t('integrations.revokeDialog.busy')}
          errorText={t('integrations.revokeDialog.error')}
          tone="danger"
          onConfirm={confirmRevoke}
          onClosed={closeRevoke}
          returnFocusTo={pendingRevoke.opener}
          fallbackFocus={revokeFallbackFocus}
        />
      )}
    </div>
  )
}
