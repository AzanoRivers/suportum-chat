import { useEffect, useRef, useState, type FormEvent } from 'react'
import { X, LogIn } from 'lucide-react'
import { Button } from '../atoms/Button'
import { Spinner } from '../atoms/Spinner'
import { WindowControls } from '../atoms/WindowControls'
import { FeedbackBanner, type Feedback } from '../atoms/FeedbackBanner'
import { FormField } from '../molecules/FormField'
import { Captcha } from '../molecules/Captcha'
import { PasswordField } from '../molecules/PasswordField'
import { ProjectLogo } from '../atoms/ProjectLogo'
import { useAuthStore } from '../store/authStore'
import { shouldResetLoginForm } from '../lib/sessionWatch'
import { useProjectBrandingPublic } from '../hooks/useProjectBrandingPublic'
import { requestAuthAnimation } from '../lib/authAnimation'
import { retryOnNetworkError } from '../lib/retry'
import { useCaptcha } from '../hooks/useCaptcha'
import { failureMessageKey, failureNeedsNewChallenge, submitRegister } from '../lib/captchaApi'
import { captchaPayload, captchaRequired, isAnswerValid, shouldRetryWithSameChallenge } from '../lib/captchaMachine'
import { useI18n, type Locale } from '../i18n'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface RegisterViewProps {
  apiUrl: string
  apiKey: string
  onBack: () => void
  onClose: () => void
  /** El panel esta siempre montado: el captcha solo se pide mientras la vista de registro es la visible. */
  active: boolean
}

export function RegisterView({ apiUrl, apiKey, onBack, onClose, active }: RegisterViewProps) {
  const { t, locale, setLocale } = useI18n()
  const { setSession, setVerified } = useAuthStore()
  const token = useAuthStore((s) => s.token)
  const { logoUrl } = useProjectBrandingPublic(apiUrl)

  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [captchaAnswer, setCaptchaAnswer] = useState('')
  const [failKey, setFailKey] = useState(0)
  const captchaInputRef = useRef<HTMLInputElement>(null)
  const captcha = useCaptcha(apiUrl, active)
  const captchaState = captcha.state
  const showCaptcha = captchaRequired(captchaState)
  const blocked = captchaState.phase === 'blocked'
  // El estado vigente al enviar, para que el reintento de red y los callbacks no lean uno viejo
  const captchaStateRef = useRef(captchaState)
  captchaStateRef.current = captchaState
  // La respuesta VIGENTE (no la del cierre) y el id del desafio con que se envio el primer intento
  const captchaAnswerRef = useRef(captchaAnswer)
  captchaAnswerRef.current = captchaAnswer
  const sentChallengeIdRef = useRef<string | null>(null)

  // La respuesta no sobrevive a un desafio nuevo (ni al salir de la vista)
  useEffect(() => { setCaptchaAnswer('') }, [captchaState.challengeSeq, active])

  // Al terminar un bloqueo se rehabilita en silencio: el aviso ya no tiene sentido
  const wasBlocked = useRef(false)
  useEffect(() => {
    if (wasBlocked.current && !blocked) setFeedback((f) => (f?.type === 'error' ? null : f))
    wasBlocked.current = blocked
  }, [blocked])

  // Panel siempre montado: se vacia el formulario al abrir o cerrar la sesion (ver LoginView)
  const prevToken = useRef(token)
  useEffect(() => {
    if (shouldResetLoginForm(prevToken.current, token)) {
      setEmail('')
      setUsername('')
      setPassword('')
      setFeedback(null)
      setCaptchaAnswer('')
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
    if (!username.trim()) {
      setFeedback({ type: 'error', message: t('auth.validation.usernameRequired') })
      return false
    }
    if (username.trim().length < 3) {
      setFeedback({ type: 'error', message: t('auth.validation.usernameMinLength') })
      return false
    }
    if (!password) {
      setFeedback({ type: 'error', message: t('auth.validation.passwordRequired') })
      return false
    }
    if (password.length < 8) {
      setFeedback({ type: 'error', message: t('auth.validation.passwordMinLength') })
      return false
    }
    if (captchaRequired(captchaStateRef.current)) {
      if (!isAnswerValid(captchaAnswer)) {
        setFeedback({ type: 'error', message: t('captcha.errors.empty') })
        captchaInputRef.current?.focus()
        return false
      }
    }
    return true
  }

  // Un intento de registro. 'network' = el servidor no respondio (sin red, caido, tiempo agotado);
  // 'done' = respondio: cuenta creada, o el error ya quedo en pantalla.
  const attemptRegister = async (): Promise<'done' | 'network'> => {
    const payload: Record<string, unknown> = { email, username, password, api_key: apiKey }
    const extra = captchaPayload(captchaStateRef.current, captchaAnswerRef.current)
    if (extra) Object.assign(payload, extra)

    const result = await submitRegister(apiUrl, payload)

    if (result.kind === 'network') return 'network'

    if (result.kind === 'success') {
      captcha.release()
      requestAuthAnimation()
      setSession(result.session.accessToken, result.session.role, result.session.userId, result.session.projectId)
      setVerified()
      return 'done'
    }

    // Un mensaje para cada caso, nunca el codigo ni el texto del servidor (ver captchaApi.failureMessageKey)
    setFeedback({ type: 'error', message: t(failureMessageKey(result)) })
    setCaptchaAnswer('')
    if (result.kind === 'blocked') {
      captcha.block(result.retryAfterMs)
    } else if (result.kind === 'invalid' && result.challenge) {
      captcha.renew(result.challenge)
      setFailKey((n) => n + 1)
      captchaInputRef.current?.focus()
    } else if (failureNeedsNewChallenge(result)) {
      captcha.end()
      captcha.refresh()
      if (result.kind === 'invalid') setFailKey((n) => n + 1)
    }
    return 'done'
  }

  // Sin red no hay nada que corregir en el formulario: el aviso lleva un boton que reintenta con los mismos datos.
  const networkFeedback = (): Feedback => ({
    type: 'error',
    message: t('captcha.errors.service'),
    action: { label: t('common.retry'), onClick: retryRegister },
  })

  const submit = async () => {
    setFeedback(null)
    if (!validate()) return

    setIsLoading(true)
    captcha.begin()
    sentChallengeIdRef.current = captchaStateRef.current.challenge?.id ?? null
    const outcome = await attemptRegister()
    if (outcome === 'network') setFeedback(networkFeedback())
    captcha.end()
    setIsLoading(false)
  }

  // Hasta 3 intentos en 3 s, con el aviso visible y su loader. Ver LoginView.
  // Lee el desafio y la respuesta vigentes. Si el desafio cambio desde el primer envio no reenvia la respuesta vieja:
  // limpia el campo y pide resolver el nuevo.
  const retryRegister = async () => {
    setIsLoading(true)
    captcha.begin()
    const attempt = async (): Promise<'done' | 'network' | 'stale'> => {
      const currentId = captchaStateRef.current.challenge?.id ?? null
      if (!shouldRetryWithSameChallenge(sentChallengeIdRef.current, currentId)) return 'stale'
      return attemptRegister()
    }
    const outcome = await retryOnNetworkError(attempt, (o) => o === 'network')
    if (outcome === 'network') {
      setFeedback(networkFeedback())
    } else if (outcome === 'stale') {
      setCaptchaAnswer('')
      setFeedback({ type: 'error', message: t('captcha.errors.renewed') })
      captchaInputRef.current?.focus()
    }
    captcha.end()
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
            {t('register.title')}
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

            <FeedbackBanner feedback={feedback} reserve />

            <form
              noValidate
              onSubmit={(e) => { void handleSubmit(e) }}
              className="flex flex-col gap-5"
            >
              <FormField
                label={t('auth.email')}
                id="register-email"
                type="email"
                value={email}
                onChange={(e) => { setEmail(e.target.value); clearFeedback() }}
                placeholder={t('register.emailPlaceholder')}
                disabled={isLoading}
                autoComplete="email"
              />

              <FormField
                label={t('auth.username')}
                id="register-username"
                type="text"
                value={username}
                onChange={(e) => { setUsername(e.target.value); clearFeedback() }}
                placeholder={t('register.usernamePlaceholder')}
                disabled={isLoading}
                autoComplete="username"
              />

              <PasswordField
                id="register-password"
                label={t('auth.password')}
                value={password}
                onValueChange={(val) => { setPassword(val); clearFeedback() }}
                placeholder={t('register.passwordPlaceholder')}
                disabled={isLoading}
              />

              {showCaptcha && (
                <Captcha
                  challenge={captchaState.challenge}
                  phase={captchaState.phase}
                  answer={captchaAnswer}
                  onAnswerChange={(v) => { setCaptchaAnswer(v); clearFeedback() }}
                  onRefresh={captcha.refresh}
                  failKey={failKey}
                  disabled={isLoading}
                  inputRef={captchaInputRef}
                />
              )}

              <Button
                type="submit"
                variant="primary"
                className="w-full mt-1"
                disabled={isLoading || blocked || (showCaptcha && captchaState.phase !== 'ready' && captchaState.phase !== 'submitting')}
              >
                {isLoading ? (
                  <>
                    <Spinner size="sm" label={t('register.creating')} />
                    {t('register.creating')}
                  </>
                ) : (
                  t('register.submit')
                )}
              </Button>
            </form>

            <button type="button" onClick={onBack} className="auth-switch-btn">
              <LogIn size={22} strokeWidth={1.5} className="auth-switch-btn__icon" />
              <span className="auth-switch-btn__texts">
                <span className="auth-switch-btn__hint">{t('register.backToLoginHint')}</span>
                <span className="auth-switch-btn__action">{t('register.backToLoginAction')}</span>
              </span>
            </button>

          </div>
        </div>
      </div>
    </div>
  )
}
