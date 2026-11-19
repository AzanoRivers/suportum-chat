// Id corto de un ticket para mostrarlo: los primeros 8 caracteres del UUID, en mayusculas.
// El valor que se copia sigue siendo el id completo.
export function shortTicketId(id: string): string {
  return id.slice(0, 8).toUpperCase()
}
