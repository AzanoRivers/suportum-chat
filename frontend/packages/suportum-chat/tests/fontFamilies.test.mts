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
    // ctx.font: solo se admite un literal (o una constante con literal en el mismo archivo) cuya familia sea generica.
    for (const m of text.matchAll(/\.font\s*=\s*(?:(['"`])([^'"`]*)\1|([A-Za-z_]\w*))/g)) {
      let value: string | undefined = m[2]
      if (value === undefined && m[3]) value = text.match(new RegExp(`const\\s+${m[3]}\\s*=\\s*(['"\`])([^'"\`]*)\\1`))?.[2]
      const family = (value ?? '').split(/\s+/).pop()?.toLowerCase() ?? ''
      if (!GENERIC.has(family)) offenders.push(`${f}: asigna ctx.font (canvas) sin familia generica`)
    }
  }
  assert.deepEqual(offenders, [])
})
