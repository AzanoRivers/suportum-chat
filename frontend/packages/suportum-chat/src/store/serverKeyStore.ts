import { create } from 'zustand'
import { beginLoad, loadFailed, loadSucceeded } from '../lib/listLoad.ts'
import { createFetchGate } from '../lib/requestSeq.ts'
import { upsertServerKey, type ServerKey } from '../lib/serverKeys.ts'

// Claves de servidor del proyecto (panel Integraciones, solo admin). Solo en memoria y solo metadatos: id, etiqueta,
// prefijo, IPs y fechas. La clave completa (sk_...) NUNCA entra aqui: la API la devuelve una sola vez al crear y vive en
// el estado local del dialogo. Aqui no hay red: las peticiones viven en lib/serverKeysApi.ts, que usa `serverKeyGate`
// para tener una sola en vuelo y descartar la respuesta de una sesion anterior. Se descarta al cerrar sesion (sessionReset).
interface ServerKeyState {
  keys: ServerKey[]
  isLoading: boolean
  hasLoaded: boolean
  failed: boolean
  /** Empieza una carga: con datos ya cargados es silenciosa. */
  startLoad: () => void
  /** Reemplaza todas las claves con la lista del servidor. */
  setKeys: (keys: ServerKey[]) => void
  setFailed: () => void
  /** Agrega o reemplaza una clave por id (la recien creada, solo sus metadatos). */
  upsertKey: (key: ServerKey) => void
  /** Marca una clave como revocada (la fila queda como auditoria). */
  markRevoked: (id: string, revokedAt: string) => void
  /** Descarta todo (cambio de sesion) e invalida lo que esta en vuelo. */
  reset: () => void
}

export const serverKeyGate = createFetchGate()

export const useServerKeyStore = create<ServerKeyState>((set) => ({
  keys: [],
  isLoading: false,
  hasLoaded: false,
  failed: false,

  startLoad: () => set((s) => beginLoad(s)),
  setKeys: (keys) => set({ keys, ...loadSucceeded() }),
  setFailed: () => set(loadFailed()),
  upsertKey: (key) => set((s) => ({ keys: upsertServerKey(s.keys, key) })),
  markRevoked: (id, revokedAt) =>
    set((s) => ({ keys: s.keys.map((k) => (k.id === id && k.revokedAt === null ? { ...k, revokedAt } : k)) })),
  reset: () => {
    serverKeyGate.invalidate()
    set({ keys: [], isLoading: false, hasLoaded: false, failed: false })
  },
}))
