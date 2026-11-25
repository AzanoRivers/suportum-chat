import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
console.log('[demo] main.tsx ejecutado')

// El widget no necesita CSS en el documento: se monta en un shadow root con su propia hoja (feature 19 fase 2).
ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
