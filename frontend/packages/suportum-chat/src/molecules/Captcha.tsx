import { useEffect, type RefObject } from 'react'
import { RefreshCw } from 'lucide-react'
import { Spinner } from '../atoms/Spinner'
import { useCaptchaCanvas } from '../hooks/useCaptchaCanvas'
import { useGlitch } from '../hooks/useGlitch'
import { sanitizeAnswer, type CaptchaChallenge, type CaptchaPhase } from '../lib/captchaMachine'
import { useI18n } from '../i18n'

const SHAKE_MS = 380

interface CaptchaProps {
  challenge: CaptchaChallenge | null
  phase: CaptchaPhase
  answer: string
  onAnswerChange: (value: string) => void
  onRefresh: () => void
  /** Sube con cada respuesta incorrecta: dispara el shake del contenedor. */
  failKey: number
  disabled?: boolean
  inputRef?: RefObject<HTMLInputElement | null>
  inputId?: string
}

/**
 * Captcha de suma: el desafio se pinta en un <canvas> (el texto nunca viaja ni se expone al DOM), con boton de
 * desafio nuevo y campo numerico de respuesta. Limitacion conocida: no tiene alternativa de audio.
 */
export function Captcha({
  challenge, phase, answer, onAnswerChange, onRefresh, failKey, disabled = false,
  inputRef, inputId = 'register-captcha',
}: CaptchaProps) {
  const { t } = useI18n()
  const canvasRef = useCaptchaCanvas(challenge)
  const { glitching, trigger } = useGlitch(SHAKE_MS)

  useEffect(() => {
    if (failKey > 0) trigger()
  }, [failKey, trigger])

  const loading = phase === 'loading' || phase === 'idle'
  const blocked = phase === 'blocked'
  const showSpinner = loading && !challenge
  const showLoadError = phase === 'error'

  return (
    <div className={`captcha${glitching ? ' captcha--shake' : ''}`}>
      <label htmlFor={inputId} className="captcha__label">{t('captcha.label')}</label>

      <div className="captcha__row">
        <div className="captcha__frame">
          <canvas
            ref={canvasRef}
            width={220}
            height={80}
            role="img"
            aria-label={t('captcha.ariaLabel')}
            className="captcha__canvas"
          />
          {showSpinner && (
            <div className="captcha__overlay">
              <Spinner size="sm" label={t('captcha.loading')} />
            </div>
          )}
          {showLoadError && <div className="captcha__overlay">{t('captcha.loadError')}</div>}
        </div>

        <button
          type="button"
          className={`captcha__refresh${loading ? ' captcha__refresh--spin' : ''}`}
          onClick={onRefresh}
          disabled={disabled || blocked || phase === 'submitting'}
          aria-label={t('captcha.refresh')}
        >
          <RefreshCw size={18} strokeWidth={1.75} />
        </button>
      </div>

      <input
        ref={inputRef}
        id={inputId}
        name="captcha"
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={3}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="done"
        value={answer}
        onChange={(e) => onAnswerChange(sanitizeAnswer(e.target.value))}
        placeholder={t('captcha.placeholder')}
        disabled={disabled || blocked || !challenge}
        className="field-input captcha__input"
      />
    </div>
  )
}
