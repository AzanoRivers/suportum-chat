import { create } from 'zustand'
import { apiClient, ApiError } from '../lib/api'
import { createFetchGate } from '../lib/requestSeq'
import { SUPPORTED_CURRENCY_CODES, parseProjectCurrency } from '../lib/currency'
import { DEFAULT_CURRENCY, normalizeCurrency } from '../lib/money'

interface CurrencyState {
  /** Moneda por defecto del proyecto (USD hasta que el servidor diga otra). */
  defaultCurrency: string
  /** Lista cerrada que acepta el servidor (la local hasta que cargue). */
  supported: string[]
  loaded: boolean
  failed: boolean
  fetchCurrency: () => Promise<boolean>
  /** Un cambio guardado o el `default_currency` que llega con el wallet. Un codigo invalido se ignora. */
  setDefault: (code: unknown) => void
  /** Guarda la moneda por defecto (`PUT /projects/currency`, solo admin). No convierte nada de lo existente. Nunca lanza. */
  saveDefault: (code: string) => Promise<{ ok: true } | { ok: false; code: string }>
  reset: () => void
}

const gate = createFetchGate()

const initial = () => ({ defaultCurrency: DEFAULT_CURRENCY, supported: [...SUPPORTED_CURRENCY_CODES], loaded: false, failed: false })

/** Moneda del chat: por defecto y lista aceptada (`GET /projects/currency`, cualquier rol). */
export const useCurrencyStore = create<CurrencyState>((set) => ({
  ...initial(),
  fetchCurrency: () =>
    gate.run(async (isCurrent) => {
      try {
        const parsed = parseProjectCurrency(await apiClient.get<unknown>('/api/v1/projects/currency'))
        if (!isCurrent()) return false
        if (parsed === null) {
          set({ failed: true })
          return false
        }
        set({ defaultCurrency: parsed.default, supported: parsed.supported, loaded: true, failed: false })
        return true
      } catch {
        if (isCurrent()) set({ failed: true })
        return false
      }
    }),
  setDefault: (code) => {
    const value = normalizeCurrency(code)
    if (value !== null) set((s) => (s.defaultCurrency === value ? s : { defaultCurrency: value }))
  },
  saveDefault: async (code) => {
    try {
      const res = await apiClient.put<unknown>('/api/v1/projects/currency', { default: code })
      // El servidor puede responder el estado; si no, vale lo enviado.
      const parsed = parseProjectCurrency(res)
      set((s) => ({ defaultCurrency: parsed?.default ?? code, supported: parsed?.supported ?? s.supported, loaded: true, failed: false }))
      return { ok: true }
    } catch (err) {
      return { ok: false, code: err instanceof ApiError ? err.code : 'INTERNAL_ERROR' }
    }
  },
  reset: () => {
    gate.invalidate()
    set(initial())
  },
}))
