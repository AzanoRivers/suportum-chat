// Utilidades minimas de CSS para los tests de estilos: sin dependencias, parser por profundidad de llaves.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PKG_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
export const STYLES_DIR = join(PKG_ROOT, 'src', 'styles')
export const DEMO_SRC_DIR = resolve(PKG_ROOT, '..', '..', 'apps', 'demo', 'src')

export function listCssFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listCssFiles(full))
    else if (entry.name.endsWith('.css')) out.push(full)
  }
  return out
}

export function readCss(file: string): string {
  return readFileSync(file, 'utf8')
}

export function relPath(file: string): string {
  return relative(PKG_ROOT, file).replaceAll(sep, '/')
}

/** Reemplaza los comentarios por espacios (conserva saltos de linea y posiciones). */
export function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

export interface CssRule {
  /** Preludio del bloque (selector o at-rule), con espacios normalizados. */
  prelude: string
  /** Preludios de los at-rules que lo contienen, de fuera hacia dentro. */
  ancestors: string[]
  line: number
}

/** Recorre todos los bloques `prelude { ... }` con su cadena de at-rules ancestros. */
export function parseRules(css: string): CssRule[] {
  const s = stripComments(css)
  const rules: CssRule[] = []
  const stack: string[] = []
  let start = 0
  let line = 1
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === '\n') line++
    else if (c === '{') {
      const prelude = s.slice(start, i).trim().replace(/\s+/g, ' ')
      rules.push({ prelude, ancestors: [...stack], line })
      stack.push(prelude)
      start = i + 1
    } else if (c === '}') {
      stack.pop()
      start = i + 1
    } else if (c === ';') start = i + 1
  }
  return rules
}

/** `@media (hover: hover)` y `@media (hover: hover) and (pointer: fine)` cuentan como protegidos. */
export function isHoverGuard(prelude: string): boolean {
  return /^@media\b[^{]*\(hover:\s*hover\)/.test(prelude)
}
