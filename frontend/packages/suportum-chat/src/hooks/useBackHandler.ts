import { useEffect } from 'react'

type SetBackHandler = ((handler: (() => void) | null) => void) | undefined

// Registra en el escritorio (OsShell) el manejador de "atras" de una app mientras `handler` no sea null.
// Se limpia al pasar a null o al desmontar, de modo que atras vuelva al launcher cuando no hay nivel interno.
export function useBackHandler(setBackHandler: SetBackHandler, handler: (() => void) | null): void {
  useEffect(() => {
    setBackHandler?.(handler)
    return () => setBackHandler?.(null)
  }, [setBackHandler, handler])
}
