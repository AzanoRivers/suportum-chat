// Nombres personalizados de los roles (f34, contrato b31). Los roles internos (`client`, `agent`, `admin`) no cambian: solo el
// texto que ve la gente. Funciones puras, sin React ni red: lectura defensiva de la API, nombre y plural de un rol, relleno de
// los marcadores de rol dentro de frases localizadas y la validacion del formulario (igual que el backend).
//
// Unico lugar del paquete que resuelve las claves `users.roles.*` (singular) y `wallet.accounts.roles.*` (plural por
// defecto): `tests/roleNames.test.mts` verifica que ningun otro archivo de `src` las use.

export type RoleId = 'client' | 'agent' | 'admin'

export const ROLE_IDS: readonly RoleId[] = ['client', 'agent', 'admin']

/** Nombre personalizado de cada rol, o null si usa el nombre por defecto. */
export type RoleNames = Readonly<Record<RoleId, string | null>>

export const NO_ROLE_NAMES: RoleNames = { client: null, agent: null, admin: null }

/** Largo maximo de un nombre de rol, en caracteres. */
export const ROLE_NAME_MAX = 24

/** Evento de socket (sin payload) con que el servidor avisa que cambiaron los nombres: hay que volver a pedirlos. */
export const ROLE_NAMES_EVENT = 'roles:updated'

/** Ruta de la API: GET (cualquier rol), PUT y DELETE (solo admin). */
export const ROLE_NAMES_PATH = '/api/v1/projects/role-names'

/** Traductor del widget (`useI18n().t`). */
export type Translate = (key: string) => string

export function isRoleId(value: unknown): value is RoleId {
  return value === 'client' || value === 'agent' || value === 'admin'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * `GET /projects/role-names` (y la respuesta de PUT): `{ role_names: { client, agent, admin } }` con texto o null. Un rol
 * ausente, vacio o que no sea texto cuenta como sin personalizar. Sin el objeto `role_names` devuelve null (respuesta inutil).
 */
export function parseRoleNames(raw: unknown): RoleNames | null {
  if (!isRecord(raw) || !isRecord(raw.role_names)) return null
  const source = raw.role_names
  const read = (id: RoleId): string | null => {
    const value = source[id]
    if (typeof value !== 'string') return null
    const clean = value.trim()
    return clean === '' ? null : clean
  }
  return { client: read('client'), agent: read('agent'), admin: read('admin') }
}

/** Mismos nombres? (para no volver a pintar sin motivo). */
export function sameRoleNames(a: RoleNames, b: RoleNames): boolean {
  return ROLE_IDS.every((id) => a[id] === b[id])
}

const VOWELS = new Set('aeiouyáéíóúüàèìòùâêîôûäëïöÿ')

/**
 * Plural de un nombre personalizado. Una sola regla simple para es y en: termina en "s" no cambia, termina en vocal (la "y"
 * cuenta como vocal) agrega "s", termina en otra letra (consonante) agrega "es". Si no termina en letra (un numero o un
 * signo) no cambia. Un nombre escrito todo en mayusculas conserva el sufijo en mayusculas.
 */
export function pluralize(name: string): string {
  const clean = name.trim()
  if (clean === '') return clean
  const last = clean.charAt(clean.length - 1)
  const lower = last.toLocaleLowerCase()
  if (lower === last.toLocaleUpperCase()) return clean // no es una letra
  if (lower === 's') return clean
  const loud = clean.length > 1 && clean === clean.toLocaleUpperCase()
  const suffix = VOWELS.has(lower) ? 's' : 'es'
  return clean + (loud ? suffix.toLocaleUpperCase() : suffix)
}

/**
 * Nombre visible de un rol. Con nombre personalizado: ese (en plural, armado con `pluralize`). Sin personalizar: el texto por
 * defecto localizado, `users.roles.*` en singular y `wallet.accounts.roles.*` en plural. Nunca devuelve vacio.
 */
export function roleName(
  role: RoleId,
  names: RoleNames,
  t: Translate,
  options: { plural?: boolean } = {},
): string {
  const plural = options.plural === true
  const custom = names[role]
  if (custom !== null && custom !== '') return plural ? pluralize(custom) : custom
  return t(plural ? `wallet.accounts.roles.${role}` : `users.roles.${role}`)
}

function upperFirst(text: string): string {
  return text === '' ? text : text.charAt(0).toLocaleUpperCase() + text.slice(1)
}

// {role.client}, {role.clients}, {Role.client}, {Role.clients}. El punto evita chocar con los marcadores de datos de las frases
// (`{client}`, `{agent}`: nombres de personas) que rellena `fillTemplate`.
const ROLE_TOKEN = /\{([rR])ole\.(client|agent|admin)(s?)\}/g

/** True si el texto trae algun marcador de rol. */
export function hasRoleTokens(template: string): boolean {
  ROLE_TOKEN.lastIndex = 0
  return ROLE_TOKEN.test(template)
}

/**
 * Rellena los marcadores de rol de una frase localizada: `{role.client}` (minuscula, para dentro de la frase),
 * `{Role.client}` (con mayuscula inicial, para el principio) y sus plurales `{role.clients}` / `{Role.clients}`. Con nombre
 * personalizado se usa tal cual (con mayuscula inicial en la forma `{Role...}`); sin personalizar, el nombre por defecto
 * (en minuscula en la forma `{role...}`). Una sola pasada: un nombre que contenga "{...}" no se vuelve a sustituir.
 */
export function fillRoleTokens(template: string, names: RoleNames, t: Translate): string {
  if (!template.includes('ole.')) return template
  return template.replace(ROLE_TOKEN, (_match: string, initial: string, role: string, plural: string) => {
    const id = role as RoleId
    const capital = initial === 'R'
    const custom = names[id]
    if (custom !== null && custom !== '') {
      const name = plural === 's' ? pluralize(custom) : custom
      return capital ? upperFirst(name) : name
    }
    const base = roleName(id, NO_ROLE_NAMES, t, { plural: plural === 's' })
    return capital ? upperFirst(base) : base.toLocaleLowerCase()
  })
}

// ── Formulario de Ajustes ───────────────────────────────────────────

/** Lo que hay escrito en los tres campos (vacio = sin personalizar). */
export type RoleDraft = Record<RoleId, string>

export type RoleNameIssue = 'tooLong' | 'invalidChars' | 'duplicate'

export type RoleNameIssues = Record<RoleId, RoleNameIssue | null>

export function draftFromNames(names: RoleNames): RoleDraft {
  return { client: names.client ?? '', agent: names.agent ?? '', admin: names.admin ?? '' }
}

/** Largo en caracteres (un emoji cuenta como uno), igual que el backend. */
export function nameLength(name: string): number {
  return Array.from(name).length
}

function hasControlChar(text: string): boolean {
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    // C0 y C1 (saltos de linea incluidos) y los separadores de linea y de parrafo de Unicode.
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) return true
  }
  return false
}

/** Clave para comparar nombres: sin importar mayusculas ni acentos. */
export function nameKey(name: string): string {
  return name.trim().normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()
}

/**
 * Problema de cada campo, con las mismas reglas del backend: recortado, 1 a 24 caracteres (vacio = sin personalizar, valido),
 * sin caracteres de control ni `<` `>`, y sin repetidos entre los tres roles (sin importar mayusculas ni acentos).
 * Los repetidos se marcan en todos los campos que chocan.
 */
export function validateRoleNames(draft: RoleDraft): RoleNameIssues {
  const issues: RoleNameIssues = { client: null, agent: null, admin: null }
  const seen = new Map<string, RoleId[]>()
  for (const id of ROLE_IDS) {
    const clean = draft[id].trim()
    if (clean === '') continue
    if (nameLength(clean) > ROLE_NAME_MAX) issues[id] = 'tooLong'
    else if (hasControlChar(clean) || clean.includes('<') || clean.includes('>')) issues[id] = 'invalidChars'
    else seen.set(nameKey(clean), [...(seen.get(nameKey(clean)) ?? []), id])
  }
  for (const ids of seen.values()) {
    if (ids.length > 1) for (const id of ids) issues[id] = 'duplicate'
  }
  return issues
}

export function hasIssues(issues: RoleNameIssues): boolean {
  return ROLE_IDS.some((id) => issues[id] !== null)
}

/** Cuerpo del PUT: solo los roles que cambiaron (ausente no se toca). Vacio = null (volver al nombre por defecto). */
export type RoleNamesPatch = Partial<Record<RoleId, string | null>>

export function buildRoleNamesPatch(saved: RoleNames, draft: RoleDraft): RoleNamesPatch {
  const patch: RoleNamesPatch = {}
  for (const id of ROLE_IDS) {
    const clean = draft[id].trim()
    const next = clean === '' ? null : clean
    if (next !== saved[id]) patch[id] = next
  }
  return patch
}

/** Hay algo que guardar? */
export function hasRoleChanges(saved: RoleNames, draft: RoleDraft): boolean {
  return Object.keys(buildRoleNamesPatch(saved, draft)).length > 0
}

/** Guardar esta habilitado: hay cambios y ningun campo tiene problemas. */
export function canSaveRoleNames(saved: RoleNames, draft: RoleDraft): boolean {
  return hasRoleChanges(saved, draft) && !hasIssues(validateRoleNames(draft))
}

/** Hay algun nombre personalizado guardado? (habilita Restablecer). */
export function hasCustomNames(names: RoleNames): boolean {
  return ROLE_IDS.some((id) => names[id] !== null)
}

/** Texto que muestra la vista previa de un campo: lo escrito si es valido, y si no (vacio o con problemas) el nombre por defecto. */
export function previewName(role: RoleId, draft: RoleDraft, issues: RoleNameIssues, t: Translate): string {
  const clean = draft[role].trim()
  const custom = clean !== '' && issues[role] === null ? clean : null
  const names: Record<RoleId, string | null> = { ...NO_ROLE_NAMES }
  names[role] = custom
  return roleName(role, names, t)
}

/** Clave i18n del mensaje de un problema de validacion. */
export function issueKey(issue: RoleNameIssue): string {
  return `settings.roles.issues.${issue}`
}
