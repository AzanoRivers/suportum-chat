// Todo `:hover` que cambie aspecto debe ir dentro de `@media (hover: hover)`: en iOS el hover queda pegado tras el tap.
// Los estados `:active` y `:focus-visible` se mantienen fuera del media query (no se revisan aqui).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEMO_SRC_DIR, STYLES_DIR, isHoverGuard, listCssFiles, parseRules, readCss, relPath } from './helpers/css.mts'

/**
 * Excepciones explicitas "archivo|selector". Hoy vacia: todo hover va protegido.
 * Agregar solo con justificacion (por ejemplo un hover que no cambia aspecto, solo cursor).
 */
const ALLOWED: ReadonlySet<string> = new Set<string>([])

function findUnguarded(dir: string): string[] {
  const found: string[] = []
  for (const file of listCssFiles(dir)) {
    for (const rule of parseRules(readCss(file))) {
      if (rule.prelude.startsWith('@') || !rule.prelude.includes(':hover')) continue
      if (rule.ancestors.some(isHoverGuard)) continue
      if (ALLOWED.has(`${relPath(file)}|${rule.prelude}`)) continue
      found.push(`${relPath(file)}:${rule.line} ${rule.prelude}`)
    }
  }
  return found
}

test('el paquete no tiene :hover fuera de @media (hover: hover)', () => {
  assert.deepEqual(findUnguarded(STYLES_DIR), [])
})

test('la demo no tiene :hover fuera de @media (hover: hover)', () => {
  assert.deepEqual(findUnguarded(DEMO_SRC_DIR), [])
})

test('el parser reconoce las dos formas validas del media query', () => {
  const css = `
    .a:hover { color: red }
    @media (hover: hover) { .b:hover { color: red } }
    @media (hover: hover) and (pointer: fine) { .c:hover { color: red } }
    @media (max-width: 10px) { .d:hover { color: red } }
  `
  const bad = parseRules(css).filter((r) => r.prelude.includes(':hover') && !r.ancestors.some(isHoverGuard)).map((r) => r.prelude)
  assert.deepEqual(bad, ['.a:hover', '.d:hover'])
})
