// Archivos de tema (f35): todos los temas del registro declaran el MISMO conjunto de tokens, el registro coincide con el CSS y
// agregar un tema solo exige su archivo, su import, su entrada y su etiqueta.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { THEME_IDS, THEMES } from '../src/lib/themes.ts'
import { STYLES_DIR, readCss, stripComments } from './helpers/css.mts'

const themeFile = (id: string) => join(STYLES_DIR, 'themes', `${id}.css`)

/** Custom properties declaradas (nombre -> ultimo valor) en todo el archivo. */
function declaredTokens(css: string): Map<string, string> {
  const out = new Map<string, string>()
  const re = /(--[a-z0-9-]+)\s*:\s*([^;{}]+);/gi
  const src = stripComments(css)
  for (let m = re.exec(src); m; m = re.exec(src)) out.set(m[1], m[2].replace(/\s+/g, ' ').trim())
  return out
}

test('cada tema del registro tiene su archivo styles/themes/<id>.css importado en globals.css', () => {
  const globals = readCss(join(STYLES_DIR, 'globals.css'))
  for (const id of THEME_IDS) {
    assert.ok(existsSync(themeFile(id)), `falta themes/${id}.css`)
    assert.ok(globals.includes(`@import './themes/${id}.css';`), `globals.css no importa themes/${id}.css`)
  }
})

test('no hay archivos de tema fuera del registro', () => {
  const known = new Set(THEME_IDS.map((id) => `${id}.css`))
  const globals = readCss(join(STYLES_DIR, 'globals.css'))
  const imported = [...globals.matchAll(/@import '\.\/themes\/([a-z0-9-]+\.css)';/g)].map((m) => m[1])
  for (const file of imported) assert.ok(known.has(file), `themes/${file} esta importado pero no esta en lib/themes.ts`)
})

test('todos los temas declaran el mismo conjunto de custom properties', () => {
  const sets = THEME_IDS.map((id) => ({ id, tokens: declaredTokens(readCss(themeFile(id))) }))
  const reference = sets[0]
  for (const other of sets.slice(1)) {
    const missing = [...reference.tokens.keys()].filter((k) => !other.tokens.has(k))
    const extra = [...other.tokens.keys()].filter((k) => !reference.tokens.has(k))
    assert.deepEqual(missing, [], `${other.id} no declara tokens de ${reference.id}: ${missing.join(' ')}`)
    assert.deepEqual(extra, [], `${other.id} declara tokens que ${reference.id} no tiene: ${extra.join(' ')}`)
  }
  assert.ok(reference.tokens.size > 60, `pocos tokens (${reference.tokens.size})`)
})

test('los tokens de color no se declaran fuera de los archivos de tema (solo lo que no varia por tema queda en tokens.css)', () => {
  const themed = declaredTokens(readCss(themeFile(THEME_IDS[0])))
  const base = declaredTokens(readCss(join(STYLES_DIR, 'tokens.css')))
  for (const name of base.keys()) {
    assert.equal(themed.has(name), false, `${name} esta en tokens.css y en el tema`)
    assert.doesNotMatch(name, /^--(color|rgb|sb|spark|arg|bg)-|^--glitch-(red|cyan)$/, `${name} es un token de tema y debe vivir en themes/`)
  }
})

test('Crew Dragon deja los tokens de respaldo en .suportum-root (para lo que se pinte fuera del div del tema)', () => {
  const css = stripComments(readCss(themeFile('crew-dragon')))
  assert.match(css, /\.suportum-root,\s*\.theme-crew-dragon\s*\{/)
  assert.match(css, /\.theme-crew-dragon\s*\{[^}]*color-scheme:\s*dark/)
})

test('cada tema declara su color-scheme y coincide con el registro', () => {
  for (const id of THEME_IDS) {
    const css = stripComments(readCss(themeFile(id)))
    const m = new RegExp(`\\.theme-${id}\\s*\\{[^}]*color-scheme:\\s*(dark|light)`).exec(css)
    assert.ok(m, `${id} no declara color-scheme en .theme-${id}`)
    assert.equal(m?.[1], THEMES[id].colorScheme, id)
  }
})

test('el registro coincide con los tokens reales: superficie de las notas y colores de la vista previa', () => {
  const hex = (v: string | undefined) => (v ?? '').toLowerCase()
  for (const id of THEME_IDS) {
    const tokens = declaredTokens(readCss(themeFile(id)))
    assert.equal(hex(tokens.get('--color-bg-surface')), hex(THEMES[id].noteSurface), `${id} noteSurface`)
    assert.equal(hex(tokens.get('--color-bg-base')), hex(THEMES[id].preview.bg), `${id} preview.bg`)
    assert.equal(hex(tokens.get('--color-bg-surface')), hex(THEMES[id].preview.surface), `${id} preview.surface`)
    assert.equal(hex(tokens.get('--color-accent')), hex(THEMES[id].preview.accent), `${id} preview.accent`)
    assert.equal(hex(tokens.get('--color-text-primary')), hex(THEMES[id].preview.text), `${id} preview.text`)
  }
})

test('los tokens derivados se declaran en el mismo bloque que sus fuentes (un var() se resuelve donde se declara)', () => {
  for (const id of THEME_IDS) {
    const tokens = declaredTokens(readCss(themeFile(id)))
    for (const [name, value] of tokens) {
      for (const m of value.matchAll(/var\((--[a-z0-9-]+)/g)) {
        assert.ok(tokens.has(m[1]), `${id}: ${name} usa ${m[1]} que no se declara en el mismo archivo de tema`)
      }
    }
  }
})
