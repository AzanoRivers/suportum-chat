// Aviso visible cuando una prueba que depende de `dist/` se omite (sin build). El runner de node:test solo cuenta "skipped"; esto
// deja ademas una linea clara en stderr para que nadie tome una suite sin build por una suite completa. `pnpm test:full` hace el build.

/** Escribe el aviso (una vez por archivo de prueba) si `missing` es true. Devuelve `missing` para usarlo como valor de `skip`. */
export function warnIfDistMissing(testFile: string, missing: boolean): boolean {
  if (missing) {
    process.stderr.write(`\n[AVISO] ${testFile}: dist/ no existe, las pruebas que dependen del build se OMITEN (no cuentan como PASS). Ejecuta \`pnpm test:full\` (build y pruebas) para la suite completa.\n\n`)
  }
  return missing
}
