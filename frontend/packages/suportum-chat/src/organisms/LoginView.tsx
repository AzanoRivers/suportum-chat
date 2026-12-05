import { useEffect, useRef, useState, type FormEvent } from 'react'
import { X, UserPlus } from 'lucide-react'
import { Button } from '../atoms/Button'
import { Spinner } from '../atoms/Spinner'
import { WindowControls } from '../atoms/WindowControls'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { FormField } from '../molecules/FormField'
import { PasswordField } from '../molecules/PasswordField'
import { ProjectLogo } from '../atoms/ProjectLogo'
import { useAuthStore } from '../store/authStore'
import { shouldResetLoginForm } from '../lib/sessionWatch'
import { useProjectBrandingPublic } from '../hooks/useProjectBrandingPublic'
import { requestAuthAnimation } from '../lib/authAnimation'
import { retryOnNetworkError } from '../lib/retry'
import { loginErrorKey } from '../lib/authErrors'
import { extractMaintenanceMessage, isMaintenanceResponse } from '../lib/maintenance'
import { loginBlockedByMaintenance } from '../store/maintenanceStore'
import { useI18n, type Locale } from '../i18n'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface LoginViewProps {
  apiUrl: string
  apiKey: string
  onRegister: () => void
  onClose: () => void
}

export function LoginView({ apiUrl, apiKey, onRegister, onClose }: LoginViewProps) {
  const { t, locale, setLocale } = useI18n()
  const { setSession } = useAuthStore()
  const token = useAuthStore((s) => s.token)
  const { logoUrl } = useProjectBrandingPublic(apiUrl)

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  // Este panel esta siempre montado: al abrir o cerrar la sesion se vacia el formulario, para que no queden el
  // correo ni la clave de la sesion anterior al volver al login.
  const prevToken = useRef(token)
  useEffect(() => {
    if (shouldResetLoginForm(prevToken.current, token)) {
      setEmail('')
      setPassword('')
      setFeedback(null)
    }
    prevToken.current = token
  }, [token])

  const clearFeedback = () => { if (feedback) setFeedback(null) }

  const validate = (): boolean => {
    if (!email.trim()) {
      setFeedback({ type: 'error', message: t('auth.validation.emailRequired') })
      return false
    }
    if (!EMAIL_RE.test(email)) {
      setFeedback({ type: 'error', message: t('auth.validation.emailInvalid') })
      return false
    }
    if (!password) {
      setFeedback({ type: 'error', message: t('auth.validation.passwordRequired') })
      return false
    }
    return true
  }

  // Un intento de inicio de sesion. 'network' = el servidor no respondio (sin red, caido, tiempo agotado);
  // 'done' = respondio: sesion iniciada, o el error ya quedo en pantalla.
  const attemptLogin = async (): Promise<'done' | 'network'> => {
    try {
      const res = await fetch(`${apiUrl}/api/v1/auth/login`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, api_key: apiKey }),
      })

      const data = await res.json() as {
        access_token?: string
        role?: 'client' | 'agent' | 'admin'
        user_id?: string
        project_id?: string
        error?: { code: string }
      }

      if (!res.ok) {
        // Credenciales validas de un no admin durante el mantenimiento: no inicia sesion y la ventana vuelve a abrirse.
        if (isMaintenanceResponse(res.status, data)) {
          loginBlockedByMaintenance(extractMaintenanceMessage(data))
          return 'done'
        }
        setFeedback({ type: 'error', message: t(loginErrorKey(data?.error?.code)) })
        return 'done'
      }

      if (data.access_token && data.role && data.user_id && data.project_id) {
        requestAuthAnimation()
        setSession(data.access_token, data.role, data.user_id, data.project_id)
      }
      return 'done'
    } catch {
      return 'network'
    }
  }

  // Sin red no hay nada que corregir en el formulario: el aviso lleva un boton que reintenta con los mismos datos.
  const networkFeedback = (): Feedback => ({
    type: 'error',
    message: t('errors.NETWORK_ERROR'),
    action: { label: t('common.retry'), onClick: retryLogin },
  })

  const submit = async () => {
    setFeedback(null)
    if (!validate()) return

    setIsLoading(true)
    const outcome = await attemptLogin()
    if (outcome === 'network') setFeedback(networkFeedback())
    setIsLoading(false)
  }

  // Hasta 3 intentos en 3 s. El aviso sigue visible con su loader mientras corre; si todos fallan vuelve a
  // aparecer con el boton listo (aviso nuevo, asi el efecto de entrada se repite). Si el servidor responde algo
  // (exito o error), attemptLogin ya dejo el resultado en pantalla.
  const retryLogin = async () => {
    setIsLoading(true)
    const outcome = await retryOnNetworkError(attemptLogin, (o) => o === 'network')
    if (outcome === 'network') setFeedback(networkFeedback())
    setIsLoading(false)
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    void submit()
  }

  return (
    <div className="flex flex-col h-full widget-bg">

      {/* Header */}
      <div className="view-header">
        <div className="view-header__accent" />
        <div className="view-header__bar">
          <span className="view-header__title">
            {t('auth.signIn')}
          </span>

          <WindowControls />

          <button
            type="button"
            onClick={onClose}
            aria-label={t('widget.close')}
            className="view-header__close"
          >
            <X size={15} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="view-body">
        <div className="lang-toggle">
          {(['en', 'es'] as Locale[]).map((lng) => (
            <button
              key={lng}
              type="button"
              onClick={() => setLocale(lng)}
              className={`lang-btn ${locale === lng ? 'lang-btn-on' : 'lang-btn-off'}`}
            >
              {lng.toUpperCase()}
            </button>
          ))}
        </div>

        <div className="min-h-full flex flex-col justify-center">
          <div className="form-body">

            <div className="login-logo-wrap">
              <ProjectLogo src={logoUrl} />
            </div>

            {/* <p className="text-xs text-(--color-text-muted) text-center -mt-2">
              {t('auth.brandSubtitle')}
            </p> */}

            <FeedbackBanner feedback={feedback} reserve />

            <form
              noValidate
              onSubmit={(e) => { void handleSubmit(e) }}
              className="flex flex-col gap-5"
            >
              <FormField
                label={t('auth.email')}
                id="login-email"
                type="email"
                value={email}
                onChange={(e) => { setEmail(e.target.value); clearFeedback() }}
                placeholder={t('auth.emailPlaceholder')}
                disabled={isLoading}
                autoComplete="email"
              />

              <PasswordField
                id="login-password"
                label={t('auth.password')}
                value={password}
                onValueChange={(val) => { setPassword(val); clearFeedback() }}
                placeholder={t('auth.passwordPlaceholder')}
                disabled={isLoading}
                withCopy={false}
                autoComplete="current-password"
              />

              <Button
                type="submit"
                variant="primary"
                className="w-full mt-1"
                disabled={isLoading}
              >
                {isLoading ? (
                  <>
                    <Spinner size="sm" label={t('auth.signingIn')} />
                    {t('auth.signingIn')}
                  </>
                ) : (
                  t('auth.signIn')
                )}
              </Button>
            </form>

            <button type="button" onClick={onRegister} className="auth-switch-btn">
              <UserPlus size={22} strokeWidth={1.5} className="auth-switch-btn__icon" />
              <span className="auth-switch-btn__texts">
                <span className="auth-switch-btn__hint">{t('auth.createAccountHint')}</span>
                <span className="auth-switch-btn__action">{t('auth.createAccountAction')}</span>
              </span>
            </button>

          </div>
        </div>
      </div>
    </div>
  )
}
