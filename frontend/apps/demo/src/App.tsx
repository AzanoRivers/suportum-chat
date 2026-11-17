import { useEffect, useState } from 'react'
import { SuportumChat } from 'suportum-chat'
import './demo.css'

const API_URL = (import.meta as any).env?.VITE_API_URL ?? 'http://localhost:8001'
const STORAGE_KEY = 'suportum_api_key'

function readStoredKey(): string {
  try { return localStorage.getItem(STORAGE_KEY) ?? '' } catch { return '' }
}

export default function App() {
  const [apiKey, setApiKey] = useState<string>(() => {
    const stored = readStoredKey()
    return stored || ((import.meta as any).env?.VITE_API_KEY ?? '')
  })

  // Sin foco u oculta: se apagan las animaciones decorativas para no gastar GPU.
  const [idle, setIdle] = useState(false)

  useEffect(() => {
    const update = () => setIdle(document.hidden || !document.hasFocus())
    update()
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  const handleSetupComplete = (key: string) => {
    try { localStorage.setItem(STORAGE_KEY, key) } catch { /* ignore */ }
    setApiKey(key)
  }

  const handleProjectReset = () => {
    try { localStorage.removeItem(STORAGE_KEY) } catch { /* ignore */ }
    setApiKey('')
  }

  return (
    <div className={`demo-root${idle ? ' demo-root--idle' : ''}`}>
      <div className="demo-center">
        <div className="demo-logo-wrap">
          <div className="demo-logo-flicker">
            <img
              src="/azanolabs-logo.png"
              alt="AzanoLabs"
              className="demo-logo"
            />
          </div>
          <span aria-hidden="true" className="demo-test-badge">
            <span className="demo-test-badge-glow">TEST</span>
            <span className="demo-test-badge-text">TEST</span>
          </span>
        </div>
        <p className="demo-hint">Widget de prueba activo</p>
      </div>
      <SuportumChat
        apiUrl={API_URL}
        apiKey={apiKey}
        position="bottom-right"
        buttonLabel="Chat - Suportum"
        onSetupComplete={handleSetupComplete}
        onProjectReset={handleProjectReset}
      />
    </div>
  )
}
