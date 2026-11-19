// Operaciones puras sobre listas con id (altas sin duplicados).

/** Reemplaza el elemento con el mismo id; si no existe lo agrega al principio. */
export function upsertById<T extends { id: string }>(list: readonly T[], item: T): T[] {
  return list.some((x) => x.id === item.id)
    ? list.map((x) => (x.id === item.id ? item : x))
    : [item, ...list]
}

/** Reemplaza el elemento con el mismo id; si no existe no cambia nada. */
export function replaceById<T extends { id: string }>(list: readonly T[], item: T): T[] {
  return list.map((x) => (x.id === item.id ? item : x))
}
