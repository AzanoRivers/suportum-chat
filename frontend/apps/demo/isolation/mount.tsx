// Monta el widget en las paginas de aislamiento igual que la demo (StrictMode + SuportumChat), con una apiUrl falsa que atiende el
// backend de prueba de `instrument.js`. Query: `theme=light` usa el tema claro (por defecto oscuro). Expone en
// `window.__isolation.api` lo que necesita el verificador: `unmount()` y `remount(theme)`.
import { StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SuportumChat } from 'suportum-chat'

type ThemeId = 'dark-dragon' | 'light-clean'

interface IsolationHarness {
  params: URLSearchParams
  live: { apiUrl: string; apiKey: string; user: string; now: string } | null
  mark: (phase: 'host' | 'widget') => void
  api: { unmount: () => void; remount: (theme: ThemeId) => void } | null
}

const harness = (window as unknown as { __isolation: IsolationHarness }).__isolation
const container = document.getElementById('root') as HTMLElement
// Modo live (`?live=<apiUrl>&apiKey=<key>`): backend real temporal. Sin el, la apiUrl falsa que atiende `instrument.js`.
const apiUrl = harness.live ? harness.live.apiUrl : 'https://isolation.invalid'
const apiKey = harness.live ? harness.live.apiKey : 'isolation-test-key'
const initialTheme: ThemeId = harness.params.get('theme') === 'light' ? 'light-clean' : 'dark-dragon'

let root: Root | null = null

function mountWidget(theme: ThemeId): void {
  // Los listeners que React registra al crear la raiz (selectionchange en document, etc.) son de la pagina host, no del widget.
  harness.mark('host')
  root = createRoot(container)
  harness.mark('widget')
  root.render(
    <StrictMode>
      <SuportumChat
        apiUrl={apiUrl}
        apiKey={apiKey}
        position="bottom-right"
        buttonLabel="Chat - Suportum"
        theme={theme}
        locale="en"
      />
    </StrictMode>,
  )
}

mountWidget(initialTheme)

harness.api = {
  unmount() {
    root?.unmount()
    root = null
    harness.mark('host')
  },
  remount(theme: ThemeId) {
    root?.unmount()
    mountWidget(theme)
  },
}
