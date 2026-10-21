import { useEffect, useState } from 'react'
import { ProjectLogo } from '../atoms/ProjectLogo'
import { useI18n } from '../i18n'
import { useProjectBrandingPublic } from '../hooks/useProjectBrandingPublic'

interface LoadingScreenProps {
  label?: string
  apiUrl?: string
}

// Nombre generico cuando el proyecto no tiene logo ni nombre (o no se pudo consultar).
const BRAND_FALLBACK = 'SuportumChat'
// Espera maxima por el branding antes de mostrar el nombre generico: si el backend
// tarda o no responde, la pantalla no se queda en blanco.
const BRAND_WAIT_MS = 1200
// Pasado este tiempo se avisa que la carga esta tardando (el verificador reintenta solo).
const SLOW_AFTER_MS = 8000

export function LoadingScreen({ label, apiUrl }: LoadingScreenProps) {
  const { t } = useI18n()
  const text = label ?? t('auth.verifyingSession')
  const { logoUrl, projectName, isLoading } = useProjectBrandingPublic(apiUrl ?? '')
  const [waited, setWaited] = useState(false)
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    const brandTimer = setTimeout(() => setWaited(true), BRAND_WAIT_MS)
    const slowTimer = setTimeout(() => setSlow(true), SLOW_AFTER_MS)
    return () => {
      clearTimeout(brandTimer)
      clearTimeout(slowTimer)
    }
  }, [])

  // Mientras llega el branding se reserva el espacio, sin mostrar un nombre que luego cambie.
  const brandReady = !isLoading || waited

  return (
    <div className="loading-screen" role="status" aria-live="polite">
      <div className={['loading-screen__brand', brandReady ? 'loading-screen__brand--ready' : ''].filter(Boolean).join(' ')}>
        {logoUrl ? (
          <div className="login-logo-wrap">
            <ProjectLogo src={logoUrl} size="md" />
          </div>
        ) : (
          <span className="loading-screen__wordmark">{projectName ?? BRAND_FALLBACK}</span>
        )}
      </div>

      <div className="loading-screen__bar" aria-hidden="true">
        <span className="loading-screen__bar-glow" />
      </div>

      <p className="loading-screen__label">{text}</p>
      {slow && <p className="loading-screen__hint">{t('auth.verifyingSlow')}</p>}
    </div>
  )
}
