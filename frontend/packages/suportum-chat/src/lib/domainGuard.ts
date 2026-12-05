// Interruptor "Validar dominio del sitio" de Ajustes (campo `enforce_domain` del proyecto). Logica pura: lectura con valor por
// defecto, cuando pedir confirmacion y el cambio optimista con vuelta atras. Ninguna funcion lanza. Sin textos (i18n fuera).

/** Activo por defecto: solo un `false` explicito lo apaga. Un valor ausente o raro se trata como activo (lado seguro). */
export function readEnforceDomain(project: unknown): boolean {
  const record = project !== null && typeof project === 'object' ? (project as Record<string, unknown>) : {}
  return record.enforce_domain !== false
}

/** Apagar la validacion quita una proteccion: pide confirmacion. Encenderla no. */
export function needsDisableConfirm(next: boolean): boolean {
  return next === false
}

export type ToggleResult = { ok: true } | { ok: false; code: string }

/**
 * Cambio optimista: aplica el valor nuevo ya, envia, y si falla devuelve el valor anterior. `apply` actualiza el estado local.
 * `send` no debe lanzar (devuelve un resultado); si lo hiciera, se trata como fallo y tambien se revierte.
 */
export async function runOptimisticToggle(
  current: boolean,
  next: boolean,
  apply: (value: boolean) => void,
  send: (value: boolean) => Promise<ToggleResult>,
): Promise<ToggleResult> {
  if (current === next) return { ok: true }
  apply(next)
  let result: ToggleResult
  try {
    result = await send(next)
  } catch {
    result = { ok: false, code: 'INTERNAL_ERROR' }
  }
  if (!result.ok) apply(current)
  return result
}
