import { useCallback, useEffect, useReducer, useRef } from 'react'
import { fetchCaptcha } from '../lib/captchaApi'
import {
  captchaReducer,
  initialCaptchaState,
  retryDelayMs,
  type CaptchaChallenge,
  type CaptchaState,
} from '../lib/captchaMachine'

// Margen para renovar un poco antes de que el servidor lo venza.
const EXPIRY_MARGIN_S = 3
const MIN_RENEW_MS = 5000
const SUBMIT_RECHECK_MS = 2000

export interface UseCaptcha {
  state: CaptchaState
  /** Pide un desafio nuevo (boton "nuevo desafio", o tras un registro que gasto el anterior). */
  refresh: () => void
  /** Usa un desafio ya recibido (respuesta CAPTCHA_INVALID) sin otra peticion. */
  renew: (challenge: CaptchaChallenge) => void
  /** Bloqueo: sin captcha ni envio durante `ms`; despues pide uno nuevo en silencio. */
  block: (ms: number) => void
  /** Marca el envio en curso: no se renueva el desafio mientras tanto. */
  begin: () => void
  end: () => void
  /** Libera todo (salir de la vista o cuenta creada). */
  release: () => void
}

/**
 * Maneja el desafio del captcha de registro. Solo trabaja mientras `active` es true (la vista de registro visible).
 * Un unico temporizador sirve para el vencimiento, los reintentos de red y el fin del bloqueo, y se limpia al
 * desmontar. Si la pestana esta oculta cuando toca pedir un desafio, la peticion espera a que vuelva a verse.
 * La respuesta del usuario vive en la vista, no aqui: este hook nunca la ve ni guarda nada persistente.
 */
export function useCaptcha(apiUrl: string, active: boolean): UseCaptcha {
  const [state, dispatch] = useReducer(captchaReducer, initialCaptchaState)
  const seqRef = useRef(0)
  const attemptRef = useRef(0)
  const submittingRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingRef = useRef<(() => void) | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const loadRef = useRef<() => void>(() => {})

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    pendingRef.current = null
  }, [])

  const cancelRequest = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
  }, [])

  const schedule = useCallback((fn: () => void, ms: number) => {
    clearTimer()
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') pendingRef.current = fn
      else fn()
    }, ms)
  }, [clearTimer])

  const scheduleExpiry = useCallback((challenge: CaptchaChallenge) => {
    const ms = Math.max(MIN_RENEW_MS, (challenge.expiresIn - EXPIRY_MARGIN_S) * 1000)
    const renewIfIdle = () => {
      if (submittingRef.current) schedule(renewIfIdle, SUBMIT_RECHECK_MS)
      else loadRef.current()
    }
    schedule(renewIfIdle, ms)
  }, [schedule])

  const startBlock = useCallback((ms: number) => {
    clearTimer()
    cancelRequest()
    submittingRef.current = false
    seqRef.current += 1
    dispatch({ type: 'block', seq: seqRef.current })
    schedule(() => {
      attemptRef.current = 0
      loadRef.current()
    }, ms)
  }, [clearTimer, cancelRequest, schedule])

  const load = useCallback(() => {
    clearTimer()
    cancelRequest()
    seqRef.current += 1
    const seq = seqRef.current
    const controller = new AbortController()
    abortRef.current = controller
    dispatch({ type: 'load', seq })
    void fetchCaptcha(apiUrl, controller.signal).then((res) => {
      if (seq !== seqRef.current) return
      if (res.kind === 'ok') {
        attemptRef.current = 0
        dispatch({ type: 'loaded', seq, challenge: res.challenge })
        scheduleExpiry(res.challenge)
      } else if (res.kind === 'disabled') {
        dispatch({ type: 'disabled', seq })
      } else if (res.kind === 'blocked') {
        startBlock(res.retryAfterMs)
      } else {
        const delay = retryDelayMs(attemptRef.current)
        if (delay === null) {
          dispatch({ type: 'failed', seq })
        } else {
          attemptRef.current += 1
          schedule(() => loadRef.current(), delay)
        }
      }
    })
  }, [apiUrl, clearTimer, cancelRequest, scheduleExpiry, startBlock, schedule])

  useEffect(() => { loadRef.current = load }, [load])

  const refresh = useCallback(() => {
    if (submittingRef.current) return
    attemptRef.current = 0
    load()
  }, [load])

  const renew = useCallback((challenge: CaptchaChallenge) => {
    clearTimer()
    cancelRequest()
    submittingRef.current = false
    attemptRef.current = 0
    seqRef.current += 1
    dispatch({ type: 'renew', seq: seqRef.current, challenge })
    scheduleExpiry(challenge)
  }, [clearTimer, cancelRequest, scheduleExpiry])

  const begin = useCallback(() => {
    submittingRef.current = true
    dispatch({ type: 'submit' })
  }, [])

  const end = useCallback(() => {
    submittingRef.current = false
    dispatch({ type: 'submitEnd' })
  }, [])

  const release = useCallback(() => {
    clearTimer()
    cancelRequest()
    submittingRef.current = false
    attemptRef.current = 0
    seqRef.current += 1
    dispatch({ type: 'release', seq: seqRef.current })
  }, [clearTimer, cancelRequest])

  // Carga al entrar a la vista de registro y libera al salir o desmontar.
  useEffect(() => {
    if (!active) return
    attemptRef.current = 0
    load()
    return release
  }, [active, load, release])

  // Si la pestana estaba oculta cuando tocaba pedir un desafio, se pide al volver a verla.
  useEffect(() => {
    if (!active || typeof document === 'undefined') return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      const fn = pendingRef.current
      pendingRef.current = null
      if (fn) fn()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [active])

  return { state, refresh, renew, block: startBlock, begin, end, release }
}
