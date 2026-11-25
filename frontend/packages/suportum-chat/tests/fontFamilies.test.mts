// Ninguna familia concreta fuera del CSS compilado: SVG (fontFamily / font-family), canvas (ctx.font) y estilos en linea.
// El CSS lo cubre la regla FONT_FAMILY_NAMED del audit; esto cubre el codigo fuente y los assets.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const SRC = new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const GENERIC = new Set(['system-ui', 'ui-sans-serif', 'sans-serif', 'monospace'])

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) files(p, out)
    else if (/\.(tsx?|svg)$/.test(name)) out.push(p)
  }
  return out
}

test('el codigo fuente (tsx, ts, svg) no nombra familias concretas', () => {
  const offenders: string[] = []
  for (const f of files(SRC)) {
    const text = readFileSync(f, 'utf8')
    for (const m of text.matchAll(/(?:fontFamily|font-family)\s*[=:]\s*(?:"([^"]*)"|'([^']*)'|\{\s*"([^"]*)"\s*\})/g)) {
      const list = (m[1] ?? m[2] ?? m[3] ?? '').split(',').map((s) => s.trim().toLowerCase())
      for (const fam of list) if (!GENERIC.has(fam)) offenders.push(`${f}: ${fam}`)
    }
    if (/\bctx\.font\s*=|\.font\s*=\s*['"`]/.test(text)) offenders.push(`${f}: asigna ctx.font (canvas)`)
  }
  assert.deepEqual(offenders, [])
})
