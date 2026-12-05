// Claves de servidor (sk_...) del panel Integraciones: tipos, lectura defensiva de lo que manda la API, validacion basica
// de etiqueta e IPs (el backend manda) y formato del prefijo. Logica pura, sin React ni stores, para probarla sola.
// La clave completa NUNCA pasa por aqui: la API la devuelve una sola vez al crear y vive solo en el estado local del dialogo.

export const MAX_SERVER_KEYS = 5
export const MAX_KEY_LABEL = 60
export const MAX_ALLOWED_IPS = 20

export interface ServerKey {
  id: string
  label: string
  /** Primeros caracteres visibles, por ejemplo `sk_live_ab12`. */
  keyPrefix: string
  /** Lista de IPs permitidas; vacia = cualquiera. */
  allowedIps: string[]
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

function ipList(value: unknown): string[] {
  let list: unknown = value
  // El servidor guarda la lista como JSON: se acepta tanto el arreglo como su texto.
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list)
    } catch {
      return []
    }
  }
  return Array.isArray(list) ? list.filter((ip): ip is string => typeof ip === 'string' && ip.trim() !== '') : []
}

/** Una clave de la API a `ServerKey`, o null si no trae id, etiqueta y prefijo. Ignora cualquier campo extra (como `key`). */
export function parseServerKey(raw: unknown): ServerKey | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const id = text(r.id)
  const label = text(r.label)
  const keyPrefix = text(r.key_prefix)
  if (id === null || label === null || keyPrefix === null) return null
  return {
    id,
    label,
    keyPrefix,
    allowedIps: ipList(r.allowed_ips),
    createdAt: text(r.created_at) ?? '',
    lastUsedAt: text(r.last_used_at),
    revokedAt: text(r.revoked_at),
  }
}

/** Lista de la API (`{ keys: [...] }`) a claves validas. Lo que no sea reconocible se descarta. */
export function parseServerKeys(data: unknown): ServerKey[] {
  const raw = data !== null && typeof data === 'object' ? (data as { keys?: unknown }).keys : null
  if (!Array.isArray(raw)) return []
  return raw.map(parseServerKey).filter((k): k is ServerKey => k !== null)
}

/** Reemplaza la clave con el mismo id; si no existe la agrega al principio. No muta. */
export function upsertServerKey(list: readonly ServerKey[], key: ServerKey): ServerKey[] {
  return list.some((k) => k.id === key.id) ? list.map((k) => (k.id === key.id ? key : k)) : [key, ...list]
}

export const isRevoked = (key: Pick<ServerKey, 'revokedAt'>): boolean => key.revokedAt !== null

export function activeKeyCount(keys: readonly Pick<ServerKey, 'revokedAt'>[]): number {
  return keys.filter((k) => !isRevoked(k)).length
}

/** Se puede crear otra clave: el tope de 5 cuenta solo las activas. */
export function canCreateKey(keys: readonly Pick<ServerKey, 'revokedAt'>[]): boolean {
  return activeKeyCount(keys) < MAX_SERVER_KEYS
}

/** Activas primero (mas recientes arriba) y revocadas al final. No muta. */
export function sortServerKeys(keys: readonly ServerKey[]): ServerKey[] {
  return [...keys].sort((a, b) => {
    if (isRevoked(a) !== isRevoked(b)) return isRevoked(a) ? 1 : -1
    return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0
  })
}

/** Prefijo para mostrar: `sk_live_ab12...`. */
export function formatKeyPrefix(prefix: string): string {
  const clean = prefix.trim()
  return clean === '' ? '' : `${clean}...`
}

export type KeyFormError = 'LABEL_REQUIRED' | 'LABEL_TOO_LONG' | 'IP_INVALID' | 'IP_TOO_MANY'

export type LabelCheck = { ok: true; label: string } | { ok: false; code: 'LABEL_REQUIRED' | 'LABEL_TOO_LONG' }

/** Etiqueta obligatoria de 1 a 60 caracteres (se recortan los espacios de los bordes). */
export function validateLabel(value: string): LabelCheck {
  const label = value.trim()
  if (label === '') return { ok: false, code: 'LABEL_REQUIRED' }
  if (label.length > MAX_KEY_LABEL) return { ok: false, code: 'LABEL_TOO_LONG' }
  return { ok: true, label }
}

export function isValidIpv4(value: string): boolean {
  const parts = value.split('.')
  if (parts.length !== 4) return false
  return parts.every((p) => /^\d{1,3}$/.test(p) && (p === '0' || !p.startsWith('0')) && Number(p) <= 255)
}

export function isValidIpv6(value: string): boolean {
  if (value === '' || /[^0-9a-fA-F:.]/.test(value)) return false
  const halves = value.split('::')
  if (halves.length > 2) return false
  const groupsOf = (part: string): string[] | null => {
    if (part === '') return []
    const groups = part.split(':')
    return groups.every((g, i) => {
      if (i === groups.length - 1 && g.includes('.')) return false
      return /^[0-9a-fA-F]{1,4}$/.test(g)
    })
      ? groups
      : null
  }
  // Un IPv4 incrustado (::ffff:1.2.3.4) solo puede ir en el ultimo grupo y vale por dos.
  let tail = halves[halves.length - 1]
  let extra = 0
  const lastColon = tail.lastIndexOf(':')
  const last = tail.slice(lastColon + 1)
  if (last.includes('.')) {
    if (!isValidIpv4(last)) return false
    tail = lastColon === -1 ? '' : tail.slice(0, lastColon)
    extra = 2
  }
  const head = halves.length === 2 ? groupsOf(halves[0]) : null
  const rest = groupsOf(tail)
  if (rest === null || (halves.length === 2 && head === null)) return false
  if (halves.length === 1) {
    return extra === 2 ? rest.length === 6 : rest.length === 8
  }
  const count = (head?.length ?? 0) + rest.length + extra
  return count <= 7
}

export function isValidIp(value: string): boolean {
  return isValidIpv4(value) || isValidIpv6(value)
}

export type IpListResult = { ok: true; ips: string[] } | { ok: false; code: 'IP_INVALID' | 'IP_TOO_MANY' }

/** Texto libre (separado por comas, espacios o saltos de linea) a una lista de IPs sin repetir. Vacio = sin restriccion. */
export function parseIpList(input: string): IpListResult {
  const tokens = input.split(/[\s,;]+/).filter((t) => t !== '')
  const ips: string[] = []
  for (const token of tokens) {
    if (!isValidIp(token)) return { ok: false, code: 'IP_INVALID' }
    if (!ips.includes(token)) ips.push(token)
  }
  if (ips.length > MAX_ALLOWED_IPS) return { ok: false, code: 'IP_TOO_MANY' }
  return { ok: true, ips }
}

export type KeyFormCheck =
  | { ok: true; label: string; allowedIps: string[] }
  | { ok: false; code: KeyFormError }

/** Valida el formulario de crear clave completo (etiqueta e IPs). Devuelve el primer error. */
export function validateKeyForm(label: string, ips: string): KeyFormCheck {
  const checkedLabel = validateLabel(label)
  if (!checkedLabel.ok) return checkedLabel
  const checkedIps = parseIpList(ips)
  if (!checkedIps.ok) return checkedIps
  return { ok: true, label: checkedLabel.label, allowedIps: checkedIps.ips }
}
