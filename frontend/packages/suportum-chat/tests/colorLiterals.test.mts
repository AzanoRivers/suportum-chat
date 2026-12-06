// Prueba guardian de colores (f35): ningun literal de color (hex, rgb, rgba, hsl, hsla) en styles/** fuera de tokens.css y themes/*,
// salvo la lista blanca de abajo. Todo color de tema va como token (themes/<id>.css) y las transparencias como `rgba(var(--rgb-x), a)`.
//
// Clasificacion de lo que se deja (el resto del barrido ya es un token):
//   (b) efecto o marca fija en todos los temas: mascaras (`#000` solo se usa como alfa), cromo del visor de imagenes, anillo blanco de
//       los controles del selector de color, degradado arcoiris pastel del badge y brillo neon de la marca.
//   (c) datos del usuario, no tema: rueda de color de las notas y paleta de colores rapidos.
// Un literal nuevo exige un token o, si de verdad es (b) o (c), una entrada aqui con su justificacion.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { STYLES_DIR, listCssFiles, readCss, relPath, stripComments } from './helpers/css.mts'

const LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(\s*[0-9][^)]*\)?/g

type Whitelist = Record<string, Record<string, number>>

const WHITELIST: Whitelist = {
  // (b) mascaras de gradiente: solo importa el alfa
  'molecules/badges.css': { '#000': 4 },
  'organisms/app-launcher.css': { '#000': 2 },
  'templates/floating-widget.css': { '#000': 2 },
  // (b) cromo fijo del visor de imagenes (sobre fondo oscuro en todos los temas)
  'molecules/image-lightbox.css': { '#fff': 2 },
  // (b) degradado pastel del badge arcoiris
  'molecules/message-bubble.css': { '#ff6fd8': 1, '#ffaa5a': 1, '#ffe46b': 1, '#6bdfb0': 1, '#70b8ff': 1 },
  // (b) brillo neon de la marca (rosa y cian)
  'molecules/project-logo.css': {
    'rgba(255, 255, 255, 0.25)': 1, 'rgba(255, 105, 180, 0.42)': 1, 'rgba(11, 210, 255, 0.45)': 1,
    'rgba(255, 255, 255, 0.38)': 1, 'rgba(255, 105, 180, 0.58)': 1, 'rgba(11, 210, 255, 0.62)': 1,
  },
  // (b) mascara y anillo blanco de los controles del selector, (c) rueda cromatica y paleta rapida de las notas
  'organisms/notes.css': {
    '#000': 2, '#fff': 2,
    'hsl(0 var(--picker-sat)': 1, 'hsl(60 var(--picker-sat)': 1, 'hsl(120 var(--picker-sat)': 1, 'hsl(180 var(--picker-sat)': 1,
    'hsl(240 var(--picker-sat)': 1, 'hsl(300 var(--picker-sat)': 1, 'hsl(360 var(--picker-sat)': 1,
    '#ef4444': 2, '#f97316': 1, '#facc15': 1, '#84cc16': 1, '#22c55e': 1, '#14b8a6': 1, '#06b6d4': 1, '#3b82f6': 1, '#a855f7': 1, '#ec4899': 1,
  },
}

function isThemeOrTokens(rel: string): boolean {
  return rel === 'src/styles/tokens.css' || rel.startsWith('src/styles/themes/')
}

function collect(): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {}
  for (const file of listCssFiles(STYLES_DIR)) {
    const rel = relPath(file)
    if (isThemeOrTokens(rel)) continue
    const matches = stripComments(readCss(file)).match(LITERAL)
    if (!matches) continue
    const counts: Record<string, number> = {}
    for (const m of matches) {
      const key = m.replace(/\s+/g, ' ')
      counts[key] = (counts[key] ?? 0) + 1
    }
    out[rel.replace('src/styles/', '')] = counts
  }
  return out
}

test('no hay literales de color nuevos en styles/** fuera de tokens y temas', () => {
  const found = collect()
  const problems: string[] = []
  for (const [file, counts] of Object.entries(found)) {
    for (const [literal, n] of Object.entries(counts)) {
      const allowed = WHITELIST[file]?.[literal] ?? 0
      if (n > allowed) problems.push(`${file}: ${literal} aparece ${n} veces (permitido ${allowed}). Usa un token de tema.`)
    }
  }
  assert.deepEqual(problems, [])
})

test('la lista blanca no tiene entradas viejas (si un literal se quito, se quita de la lista)', () => {
  const found = collect()
  const stale: string[] = []
  for (const [file, literals] of Object.entries(WHITELIST)) {
    for (const [literal, n] of Object.entries(literals)) {
      const actual = found[file]?.[literal] ?? 0
      if (actual !== n) stale.push(`${file}: ${literal} esta en la lista con ${n} y hay ${actual}`)
    }
  }
  assert.deepEqual(stale, [])
})

test('los componentes no llevan overrides por nombre de tema con literales (los overrides, si quedan, usan tokens)', () => {
  const offenders: string[] = []
  for (const file of listCssFiles(STYLES_DIR)) {
    const rel = relPath(file)
    if (isThemeOrTokens(rel)) continue
    const css = stripComments(readCss(file))
    for (const m of css.matchAll(/[^{}]*\.theme-[a-z0-9-]+[^{}]*\{[^}]*\}/g)) {
      if (LITERAL.test(m[0])) offenders.push(`${rel}: ${m[0].trim().slice(0, 80)}`)
      LITERAL.lastIndex = 0
    }
  }
  assert.deepEqual(offenders, [])
})

test('ningun CSS de componente nombra el id obsoleto dark-dragon', () => {
  for (const file of listCssFiles(STYLES_DIR)) {
    assert.doesNotMatch(stripComments(readCss(file)), /dark-dragon/, relPath(file))
  }
})
