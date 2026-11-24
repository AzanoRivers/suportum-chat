import { useEffect, useRef } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'
import { TimerOff } from 'lucide-react'
import { Button } from '../atoms/Button'
import { GlitchText } from '../atoms/GlitchText'
import { useSessionNoticeStore } from '../store/sessionNoticeStore'
import { NOTICE_IN_MS, NOTICE_OUT_MS, phaseDurationMs, phaseTimeoutEvent } from '../lib/sessionExpiry'
import { useI18n } from '../i18n'

// Las duraciones viven en lib/sessionExpiry.ts y se publican al CSS: el temporizador y la animacion no se desfasan.
const noticeVars = {
  '--session-notice-in-ms': `${NOTICE_IN_MS}ms`,
  '--session-notice-out-ms': `${NOTICE_OUT_MS}ms`,
} as CSSProperties

/**
 * Aviso "Tu sesion expiro" que cubre el panel con entrada glitch y queda abierto hasta que el usuario pulsa Ok. Ok
 * lanza la salida glitch (y el cierre de sesion, ver useSessionWatch). Solo existe montado mientras el panel es
 * visible: si el widget estaba minimizado o cerrado, el aviso espera y se muestra al abrirlo. El unico temporizador es
 * el de la salida. El foco va al boton al abrirse y Enter/Escape cierran (el contenido de debajo es inert, ver WidgetShell).
 */
export function SessionExpiredOverlay() {
  const { t } = useI18n()
  const phase = useSessionNoticeStore((s) => s.phase)
  const dispatch = useSessionNoticeStore((s) => s.dispatch)
  const okRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const ms = phaseDurationMs(phase)
    const event = phaseTimeoutEvent(phase)
    if (ms === null || event === null) return
    const timer = setTimeout(() => dispatch(event), ms)
    return () => clearTimeout(timer)
  }, [phase, dispatch])

  const open = phase === 'overlay'
  useEffect(() => {
    if (open) okRef.current?.querySelector('button')?.focus()
  }, [open])

  if (phase !== 'overlay' && phase !== 'leaving') return null
  const leaving = phase === 'leaving'

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' || e.key === 'Enter') {
      e.preventDefault()
      dispatch('ok')
    }
  }

  return (
    <div
      className={`session-notice ${leaving ? 'suportum-glitch-out' : 'suportum-glitch-in'}`}
      style={noticeVars}
      role="alertdialog"
      aria-modal="true"
      aria-live="assertive"
      aria-label={t('session.expiredTitle')}
      aria-describedby="session-notice-body"
      aria-hidden={leaving ? true : undefined}
      onKeyDown={onKeyDown}
    >
      <div className="session-notice__card">
        <TimerOff size={30} strokeWidth={1.5} className="session-notice__icon" />
        <GlitchText className="session-notice__title">{t('session.expiredTitle')}</GlitchText>
        <p id="session-notice-body" className="session-notice__body">{t('session.expiredBody')}</p>
        <div ref={okRef} className="session-notice__actions">
          <Button size="md" className="session-notice__ok" onClick={() => dispatch('ok')} disabled={leaving}>
            {t('session.ok')}
          </Button>
        </div>
      </div>
    </div>
  )
}
