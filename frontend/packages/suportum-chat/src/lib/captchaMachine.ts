// Maquina de estados pura del captcha de registro. Sin DOM ni efectos: el hook useCaptcha la maneja con useReducer.
// Fases: idle -> loading -> ready -> submitting -> (ready con desafio nuevo | blocked), o unavailable (captcha
// desactivado en el servidor) y error (red, tras agotar los reintentos automaticos).
// Las respuestas viejas se descartan con `seq`: cada carga o cambio de desafio lleva un numero nuevo, y un evento
// asincrono con un numero distinto al vigente se ignora.

export type CaptchaPoint = readonly [number, number]

export interface CaptchaChallenge {
  id: string
  width: number
  height: number
  strokes: CaptchaPoint[][]
  noise: CaptchaPoint[][]
  /** Segundos de vida segun el servidor. */
  expiresIn: number
}

export type CaptchaPhase = 'idle' | 'loading' | 'ready' | 'submitting' | 'blocked' | 'unavailable' | 'error'

export interface CaptchaState {
  phase: CaptchaPhase
  challenge: CaptchaChallenge | null
  /** Sube con cada desafio nuevo: la molecule lo usa para disparar el glitch. */
  challengeSeq: number
  seq: number
}

export type CaptchaEvent =
  | { type: 'load'; seq: number }
  | { type: 'loaded'; seq: number; challenge: CaptchaChallenge }
  | { type: 'disabled'; seq: number }
  | { type: 'failed'; seq: number }
  | { type: 'renew'; seq: number; challenge: CaptchaChallenge }
  | { type: 'block'; seq: number }
  | { type: 'submit' }
  | { type: 'submitEnd' }
  | { type: 'release'; seq: number }

export const initialCaptchaState: CaptchaState = { phase: 'idle', challenge: null, challengeSeq: 0, seq: 0 }

export function captchaReducer(state: CaptchaState, event: CaptchaEvent): CaptchaState {
  switch (event.type) {
    case 'load':
      return { ...state, phase: 'loading', seq: event.seq }
    case 'loaded':
      if (event.seq !== state.seq) return state
      return { phase: 'ready', challenge: event.challenge, challengeSeq: state.challengeSeq + 1, seq: event.seq }
    case 'renew':
      return { phase: 'ready', challenge: event.challenge, challengeSeq: state.challengeSeq + 1, seq: event.seq }
    case 'disabled':
      if (event.seq !== state.seq) return state
      return { ...state, phase: 'unavailable', challenge: null }
    case 'failed':
      if (event.seq !== state.seq) return state
      return { ...state, phase: 'error', challenge: null }
    case 'block':
      return { ...state, phase: 'blocked', challenge: null, seq: event.seq }
    case 'submit':
      return state.phase === 'ready' ? { ...state, phase: 'submitting' } : state
    case 'submitEnd':
      return state.phase === 'submitting' ? { ...state, phase: 'ready' } : state
    case 'release':
      return { phase: 'idle', challenge: null, challengeSeq: state.challengeSeq, seq: event.seq }
    default:
      return state
  }
}

// Reintentos automaticos ante fallo de red: 2 como maximo (1 s y 3 s), despues queda el boton.
const RETRY_DELAYS_MS: readonly number[] = [1000, 3000]

/** Espera antes del reintento numero `attempt` (0 = primero), o null si ya no quedan reintentos automaticos. */
export function retryDelayMs(attempt: number): number | null {
  return Number.isInteger(attempt) && attempt >= 0 && attempt < RETRY_DELAYS_MS.length ? RETRY_DELAYS_MS[attempt] : null
}

const MAX_POLYLINES = 200
const MAX_POINTS = 400
const DEFAULT_EXPIRES_S = 120
const MIN_EXPIRES_S = 10
const MAX_EXPIRES_S = 900
const MAX_SIZE = 1000

function parsePolylines(raw: unknown): CaptchaPoint[][] | null {
  if (!Array.isArray(raw) || raw.length > MAX_POLYLINES) return null
  const out: CaptchaPoint[][] = []
  for (const line of raw) {
    if (!Array.isArray(line) || line.length > MAX_POINTS) return null
    const pts: CaptchaPoint[] = []
    for (const p of line) {
      if (!Array.isArray(p) || p.length < 2) return null
      const x: unknown = p[0]
      const y: unknown = p[1]
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null
      pts.push([x, y])
    }
    out.push(pts)
  }
  return out
}

/** Valida el cuerpo del servidor. Devuelve null si algo no cuadra (nunca lanza). */
export function parseChallenge(raw: unknown): CaptchaChallenge | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.captcha_id !== 'string' || r.captcha_id.length === 0 || r.captcha_id.length > 200) return null
  const width = r.width
  const height = r.height
  if (typeof width !== 'number' || typeof height !== 'number') return null
  if (!(width > 0 && width <= MAX_SIZE && height > 0 && height <= MAX_SIZE)) return null
  const strokes = parsePolylines(r.strokes)
  const noise = parsePolylines(r.noise ?? [])
  if (!strokes || !noise) return null
  const exp = typeof r.expires_in === 'number' && Number.isFinite(r.expires_in) ? r.expires_in : DEFAULT_EXPIRES_S
  const expiresIn = Math.min(MAX_EXPIRES_S, Math.max(MIN_EXPIRES_S, exp))
  return { id: r.captcha_id, width, height, strokes, noise, expiresIn }
}

export const CAPTCHA_ANSWER_MAX = 3

/** Deja solo digitos, maximo 3. */
export function sanitizeAnswer(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, CAPTCHA_ANSWER_MAX)
}

/** Valida la respuesta antes de enviar: 1 a 3 digitos. */
export function isAnswerValid(answer: string): boolean {
  return /^[0-9]{1,3}$/.test(answer)
}

/** El captcha es obligatorio salvo que el servidor lo tenga desactivado. */
export function captchaRequired(state: CaptchaState): boolean {
  return state.phase !== 'unavailable'
}

/**
 * Un reintento (tras un fallo de red) solo puede reenviar la respuesta ya escrita si el desafio vigente sigue siendo
 * el mismo que se envio la primera vez. Si se renovo entre medias, reenviar la respuesta vieja con el id nuevo
 * sumaria un fallo al limite por IP: hay que pedirle al usuario que resuelva el nuevo.
 */
export function shouldRetryWithSameChallenge(idSent: string | null, currentId: string | null): boolean {
  return idSent === currentId
}

/** Campos del registro: null si no hay captcha que enviar (servidor con captcha desactivado). */
export function captchaPayload(
  state: CaptchaState,
  answer: string,
): { captcha_id: string; captcha_answer: string } | null {
  if (!state.challenge || (state.phase !== 'ready' && state.phase !== 'submitting')) return null
  return { captcha_id: state.challenge.id, captcha_answer: answer }
}
