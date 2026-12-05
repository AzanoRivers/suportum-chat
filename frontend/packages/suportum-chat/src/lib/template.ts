// Rellena marcadores {clave} de un texto localizado en una sola pasada. Los valores se insertan tal cual (nunca se
// interpretan como patrones de reemplazo: "$$", "$&") y un valor que contenga "{otra}" no se vuelve a sustituir.
export function fillTemplate(template: string, vars: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (match: string, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? (vars[key] as string) : match,
  )
}
