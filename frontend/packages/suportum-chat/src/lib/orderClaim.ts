// Reclamo de una compra por el comprador (rol client): validacion y normalizacion de lo que escribe, y como se clasifica el
// resultado. Funciones puras, sin React ni red. El servidor decide siempre: aqui solo se evita enviar basura y se muestra UN
// solo mensaje para cualquier fallo de datos, sin decir que parte no coincide. Nada de esto se guarda en ningun almacenamiento.

export const REFERENCE_PREFIX = 'ORD-'
/** Largo de `ORD-` + 8 hex: lo maximo que se acepta al escribir. */
export const MAX_REFERENCE_CHARS = 12
export const MAX_PAYMENT_ID_CHARS = 200

const REFERENCE_PATTERN = /^(?:ORD-)?[0-9A-F]{8}$/

/** Referencia como se muestra y se envia: mayusculas y sin ningun espacio (tambien los del medio). */
export function normalizeReference(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, '').toUpperCase().slice(0, MAX_REFERENCE_CHARS) : ''
}

/** Id de pago: texto libre, solo se recortan los bordes. */
export function normalizePaymentId(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : ''
}

/** `ORD-` mas 8 caracteres hexadecimales, o solo los 8 (el prefijo es opcional al escribir). */
export function isValidReference(normalized: string): boolean {
  return REFERENCE_PATTERN.test(normalized)
}

export type ClaimField = 'reference' | 'paymentId'

export type ClaimInput =
  | { ok: true; reference: string; paymentId: string }
  | { ok: false; field: ClaimField }

/** Valida lo escrito. La referencia valida siempre sale con el prefijo (`ORD-1A2B3C4D`). */
export function validateClaim(rawReference: unknown, rawPaymentId: unknown): ClaimInput {
  const reference = normalizeReference(rawReference)
  if (!isValidReference(reference)) return { ok: false, field: 'reference' }
  const paymentId = normalizePaymentId(rawPaymentId)
  if (paymentId === '' || paymentId.length > MAX_PAYMENT_ID_CHARS) return { ok: false, field: 'paymentId' }
  return { ok: true, reference: reference.startsWith(REFERENCE_PREFIX) ? reference : `${REFERENCE_PREFIX}${reference}`, paymentId }
}

/**
 * Tipo de fallo para elegir el texto. `notFound` agrupa todo lo que el servidor dice de los datos (404 y validacion): un solo
 * mensaje, sin distinguir causas. `rateLimited` es el 429; `network` no hubo respuesta; `other` cualquier error inesperado.
 */
export type ClaimFailureKind = 'notFound' | 'rateLimited' | 'network' | 'other'

export function classifyClaimFailure(status: number): ClaimFailureKind {
  if (status === 0) return 'network'
  if (status === 429) return 'rateLimited'
  if (status === 404 || status === 400 || status === 422) return 'notFound'
  return 'other'
}

export type ClaimResult =
  | { ok: true }
  | { ok: false; kind: ClaimFailureKind; retryAfterSeconds?: number }

/** Minutos (hacia arriba) que indica Retry-After, o null si no llego o no es util. */
export function retryAfterMinutes(seconds: number | undefined): number | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null
  return Math.max(1, Math.ceil(seconds / 60))
}

/** Clave i18n del mensaje de un fallo. Todo lo que el servidor dice de los datos usa la misma clave: no se distingue la causa. */
export function claimFailureKey(kind: ClaimFailureKind, minutes: number | null): string {
  switch (kind) {
    case 'notFound': return 'orders.claim.notFound'
    case 'rateLimited': return minutes === null ? 'orders.claim.rateLimited' : 'orders.claim.rateLimitedIn'
    case 'network': return 'errors.NETWORK_ERROR'
    case 'other': return 'errors.INTERNAL_ERROR'
  }
}
