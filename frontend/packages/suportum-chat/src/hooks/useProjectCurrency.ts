import { useEffect } from 'react'
import { useCurrencyStore } from '../store/currencyStore'

/** Moneda por defecto y lista aceptada del chat. Pide al servidor una vez (la primera vez que algo la necesita). */
export function useProjectCurrency() {
  const defaultCurrency = useCurrencyStore((s) => s.defaultCurrency)
  const supported = useCurrencyStore((s) => s.supported)
  const loaded = useCurrencyStore((s) => s.loaded)
  const failed = useCurrencyStore((s) => s.failed)

  useEffect(() => {
    if (!loaded) void useCurrencyStore.getState().fetchCurrency()
  }, [loaded])

  return { defaultCurrency, supported, loaded, failed }
}
