// Motor de maquinas de estados: pequeno, generico, puro y sincrono. Misma forma que el del backend
// (backend/app/core/machines/engine.py): sin React, sin stores, sin red y sin lanzar excepciones.
// Toda consulta devuelve un resultado explicito: { ok: true, target } o { ok: false, code }.
// La maquina DECIDE; quien la llama EJECUTA los efectos.
//
// Reglas de evaluacion (son el contrato de errores):
//   - Las transiciones se prueban en el orden en que se declararon; la primera que coincide con (estado, evento) y
//     cuyas guardas pasan todas, gana.
//   - Las guardas de una transicion se evaluan en orden y el primer fallo gana.
//   - Si ninguna transicion pasa, se devuelve el fallo de la primera que coincidia. Si ninguna coincide:
//     NO_TRANSITION, o UNKNOWN_STATE si el estado no existe en la maquina.
//   - Una guarda o un destino calculado que fallan no tumban al llamador: se niegan con GUARD_ERROR.

export const ANY = 'ANY' as const
export const STAY = 'STAY' as const

export const NO_TRANSITION = 'NO_TRANSITION'
export const UNKNOWN_STATE = 'UNKNOWN_STATE'
export const GUARD_ERROR = 'GUARD_ERROR'
/** Una guarda del contrato que esta maquina no sabe evaluar: se niega para no abrir permisos por error. */
export const GUARD_UNRESOLVED = 'GUARD_UNRESOLVED'

export type Decision<S extends string = string> = { ok: true; target: S } | { ok: false; code: string }

/** Funcion pura: devuelve null si pasa o el codigo de error si no. */
export type GuardCheck<C, P> = (ctx: C, payload: P | undefined) => string | null

export interface Guard<C, P> {
  readonly name: string
  readonly check: GuardCheck<C, P>
}

/** Destino que se calcula con el evento (p. ej. "cambiar a X"). El nombre es el que se publica en toDict. */
export interface ComputedTarget<S extends string, C, P> {
  readonly computed: string
  readonly resolve: (ctx: C, payload: P | undefined) => S
}

export type Source<S extends string> = S | readonly S[] | typeof ANY
export type Target<S extends string, C, P> = S | typeof STAY | ComputedTarget<S, C, P>

export interface Transition<S extends string, E extends string, C, P> {
  readonly source: Source<S>
  readonly event: E
  readonly target: Target<S, C, P>
  readonly guards?: readonly Guard<C, P>[]
  readonly label?: string
}

export interface StateDef<S extends string> {
  readonly name: S
  readonly final: boolean
}

export interface MachineConfig<S extends string, E extends string, C, P> {
  readonly name: string
  readonly states: readonly StateDef<S>[]
  readonly initial: S
  readonly transitions: readonly Transition<S, E, C, P>[]
  /** Datos derivados y serializables que se publican en toDict. */
  readonly meta?: Readonly<Record<string, unknown>>
}

/** Forma serializable de una maquina (la que exporta el backend como contrato). */
export interface MachineTable {
  readonly name: string
  readonly initial: string
  readonly states: readonly { readonly name: string; readonly final: boolean }[]
  readonly events: readonly string[]
  readonly transitions: readonly {
    readonly source: string | readonly string[]
    readonly event: string
    readonly target: string | { readonly computed: string }
    readonly guards: readonly string[]
    readonly label: string | null
  }[]
  readonly meta: Readonly<Record<string, unknown>>
}

export interface Machine<S extends string, E extends string, C, P> {
  readonly name: string
  readonly initial: S
  readonly states: readonly StateDef<S>[]
  readonly stateNames: readonly S[]
  readonly finalStates: readonly S[]
  readonly events: readonly E[]
  readonly meta: Readonly<Record<string, unknown>>
  /** Guardas del contrato sin implementacion en esta maquina (lista vacia si todo se resolvio). */
  readonly unresolvedGuards: readonly string[]
  has: (state: string) => state is S
  isFinal: (state: string) => boolean
  /** Decide si `event` procede desde `state` y a que estado lleva. No ejecuta efectos. */
  fire: (state: string, event: E, ctx: C, payload?: P) => Decision<S>
  /** Igual que fire: consulta sin ejecutar nada. Se mantiene el nombre por claridad en el llamador. */
  can: (state: string, event: E, ctx: C, payload?: P) => Decision<S>
  /** Eventos cuyas guardas pasan desde `state` con este contexto, en orden de declaracion. */
  allowedEvents: (state: string, ctx: C, payload?: P) => E[]
  toDict: () => MachineTable
  describe: () => string
  /** Problemas de la definicion (lista vacia si esta bien). No lanza: sirve para las pruebas. */
  validate: () => string[]
}

export function guard<C, P>(name: string, check: GuardCheck<C, P>): Guard<C, P> {
  return { name, check }
}

export function computed<S extends string, C, P>(
  name: string,
  resolve: (ctx: C, payload: P | undefined) => S,
): ComputedTarget<S, C, P> {
  return { computed: name, resolve }
}

function isComputed<S extends string, C, P>(target: Target<S, C, P>): target is ComputedTarget<S, C, P> {
  return typeof target === 'object'
}

function matches<S extends string>(source: Source<S>, state: string): boolean {
  if (source === ANY) return true
  if (typeof source === 'string') return source === state
  return (source as readonly string[]).includes(state)
}

function runGuard<C, P>(g: Guard<C, P>, ctx: C, payload: P | undefined): string | null {
  try {
    return g.check(ctx, payload)
  } catch {
    return GUARD_ERROR
  }
}

export function createMachine<S extends string, E extends string, C, P = unknown>(
  config: MachineConfig<S, E, C, P>,
  unresolvedGuards: readonly string[] = [],
): Machine<S, E, C, P> {
  const stateNames = config.states.map((s) => s.name)
  const finalStates = config.states.filter((s) => s.final).map((s) => s.name)
  const events: E[] = []
  for (const t of config.transitions) if (!events.includes(t.event)) events.push(t.event)

  const has = (state: string): state is S => (stateNames as readonly string[]).includes(state)

  const resolve = (
    state: string, event: E, ctx: C, payload: P | undefined,
  ): { transition: Transition<S, E, C, P> } | { code: string } => {
    if (!has(state)) return { code: UNKNOWN_STATE }
    const candidates = config.transitions.filter((t) => t.event === event && matches(t.source, state))
    if (candidates.length === 0) return { code: NO_TRANSITION }
    let firstCode: string | null = null
    for (const transition of candidates) {
      let failure: string | null = null
      for (const g of transition.guards ?? []) {
        failure = runGuard(g, ctx, payload)
        if (failure !== null) break
      }
      if (failure === null) return { transition }
      if (firstCode === null) firstCode = failure
    }
    return { code: firstCode ?? NO_TRANSITION }
  }

  const fire = (state: string, event: E, ctx: C, payload?: P): Decision<S> => {
    const found = resolve(state, event, ctx, payload)
    if ('code' in found) return { ok: false, code: found.code }
    const target = found.transition.target
    if (target === STAY) return { ok: true, target: state as S }
    if (isComputed(target)) {
      try {
        return { ok: true, target: target.resolve(ctx, payload) }
      } catch {
        return { ok: false, code: GUARD_ERROR }
      }
    }
    return { ok: true, target }
  }

  const toDict = (): MachineTable => ({
    name: config.name,
    initial: config.initial,
    states: config.states.map((s) => ({ name: s.name, final: s.final })),
    events: [...events],
    transitions: config.transitions.map((t) => ({
      source: Array.isArray(t.source) ? [...(t.source as readonly string[])].sort() : (t.source as string),
      event: t.event,
      target: isComputed(t.target) ? { computed: t.target.computed } : t.target,
      guards: (t.guards ?? []).map((g) => g.name),
      label: t.label ?? null,
    })),
    meta: config.meta ?? {},
  })

  const validate = (): string[] => {
    const problems: string[] = []
    if (new Set(stateNames).size !== stateNames.length) problems.push('duplicate states')
    if (!has(config.initial)) problems.push('initial state is not declared')
    for (const t of config.transitions) {
      const sources = t.source === ANY ? [] : typeof t.source === 'string' ? [t.source] : [...(t.source as readonly string[])]
      for (const s of sources) if (!has(s)) problems.push(`unknown source ${s} in event ${t.event}`)
      if (typeof t.target === 'string' && t.target !== STAY && !has(t.target)) {
        problems.push(`unknown target ${t.target} in event ${t.event}`)
      }
    }
    return problems
  }

  const describe = (): string => {
    const lines = [`machine ${config.name} (initial=${config.initial})`]
    for (const row of toDict().transitions) {
      const target = typeof row.target === 'string' ? row.target : `computed:${row.target.computed}`
      lines.push(`  ${JSON.stringify(row.source)} --${row.event}--> ${target}  guards=${JSON.stringify(row.guards)}`)
    }
    return lines.join('\n')
  }

  return {
    name: config.name,
    initial: config.initial,
    states: config.states,
    stateNames,
    finalStates,
    events,
    meta: config.meta ?? {},
    unresolvedGuards,
    has,
    isFinal: (state) => finalStates.some((s) => s === state),
    fire,
    can: fire,
    allowedEvents: (state, ctx, payload) => events.filter((e) => fire(state, e, ctx, payload).ok),
    toDict,
    describe,
    validate,
  }
}

/**
 * Construye una maquina desde su tabla serializable (el contrato del backend). `guards` y `targets` son las
 * implementaciones por nombre. Una guarda de la tabla sin implementacion en `guards` ni en `serverGuards`
 * se niega (GUARD_UNRESOLVED) y queda en `unresolvedGuards`. Las `serverGuards` dependen de datos que solo el
 * servidor tiene (bloqueos, limites, la cuenta destino): aqui pasan y el servidor decide al ejecutar.
 */
export function createMachineFromTable<S extends string, E extends string, C, P = unknown>(
  table: MachineTable,
  impl: {
    guards: Readonly<Record<string, GuardCheck<C, P>>>
    serverGuards: readonly string[]
    targets: Readonly<Record<string, (ctx: C, payload: P | undefined) => S>>
  },
): Machine<S, E, C, P> {
  const unresolved: string[] = []
  const build = (name: string): Guard<C, P> => {
    const check = impl.guards[name]
    if (check) return guard(name, check)
    if (impl.serverGuards.includes(name)) return guard(name, () => null)
    if (!unresolved.includes(name)) unresolved.push(name)
    return guard(name, () => GUARD_UNRESOLVED)
  }
  const markUnresolved = (name: string): void => {
    if (!unresolved.includes(name)) unresolved.push(name)
  }
  // Un destino calculado sin implementacion se resuelve como STAY, y la transicion se niega con una guarda.
  const buildTarget = (target: string | { computed: string }): Target<S, C, P> => {
    if (typeof target === 'string') return target as S | typeof STAY
    const fn = impl.targets[target.computed]
    if (fn) return computed(target.computed, fn)
    markUnresolved(target.computed)
    return computed<S, C, P>(target.computed, (): S => '' as S)
  }
  const missingTarget = (target: string | { computed: string }): boolean =>
    typeof target !== 'string' && !impl.targets[target.computed]
  return createMachine<S, E, C, P>({
    name: table.name,
    initial: table.initial as S,
    states: table.states.map((s) => ({ name: s.name as S, final: s.final })),
    transitions: table.transitions.map((t) => ({
      source: t.source as Source<S>,
      event: t.event as E,
      target: buildTarget(t.target),
      guards: [
        ...(missingTarget(t.target) ? [guard<C, P>('target', () => GUARD_UNRESOLVED)] : []),
        ...t.guards.map(build),
      ],
      ...(t.label === null ? {} : { label: t.label }),
    })),
    meta: table.meta,
  }, unresolved)
}
