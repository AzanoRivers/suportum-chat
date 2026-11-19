// Borradores del campo de texto por sala. Logica pura (sin React ni stores): el store en
// store/draftStore.ts la usa y los tests de node la prueban directo. Un borrador vacio no se guarda.
export type Drafts = Readonly<Record<string, string>>

/** Borrador de una sala, o cadena vacia si no hay. */
export function getDraft(drafts: Drafts, roomId: string): string {
  return Object.prototype.hasOwnProperty.call(drafts, roomId) ? drafts[roomId] : ''
}

/** Copia con el borrador de la sala reemplazado. Un texto vacio (o solo espacios) lo descarta. */
export function withDraft(drafts: Drafts, roomId: string, value: string): Drafts {
  const empty = value.trim() === ''
  if (empty) return withoutDraft(drafts, roomId)
  if (drafts[roomId] === value) return drafts
  return { ...drafts, [roomId]: value }
}

/** Copia sin el borrador de la sala (la misma referencia si no habia). */
export function withoutDraft(drafts: Drafts, roomId: string): Drafts {
  if (!Object.prototype.hasOwnProperty.call(drafts, roomId)) return drafts
  const rest: Record<string, string> = { ...drafts }
  delete rest[roomId]
  return rest
}
