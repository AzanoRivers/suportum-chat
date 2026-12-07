// Temas de CartumCMS en Suportum (f42): fidelidad de los colores de Cartum, registro con 10 temas, selector y proveedor.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, test } from 'node:test'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'
import { stepIndex } from '../src/lib/appearanceUi.ts'
import { contrastRatio } from '../src/lib/noteColor.ts'
import { PKG_ROOT, STYLES_DIR, listCssFiles, readCss } from './helpers/css.mts'
import { hueDistance, resolveToken, themeTokens, toHsl } from './helpers/themeCss.mts'
import { resolveInitialTheme, storeTheme } from '../src/lib/themeStorage.ts'
import { STORAGE_KEYS, setPersistence, setStorageBackend, type StorageBackend } from '../src/lib/safeStorage.ts'
import { DEFAULT_THEME, THEME_IDS, THEMES, isDefaultTheme, isThemeId, normalizeTheme, parseTheme, type ThemeId } from '../src/lib/themes.ts'

interface Cartum {
  scheme: 'dark' | 'light'
  bg: string; surface: string; surface2: string; border: string; primary: string; accent: string
  text: string; muted: string; danger: string; success: string; warning: string
}

/**
 * Los valores de Cartum (cms/app/theme.css). No cambiar: esta prueba existe para que no se desvien. Los 3 temas claros y los
 * fondos de Dusk deben coincidir exactos; los 5 oscuros de COMFORT_IDS se aclararon en f43 y se comparan por matiz (ver abajo).
 */
const CARTUM: Record<string, Cartum> = {
  dark: { scheme: 'dark', bg: '#0a0a0f', surface: '#111118', surface2: '#1a1a24', border: '#2a2a38', primary: '#6366f1', accent: '#22d3ee', text: '#e2e8f0', muted: '#94a3b8', danger: '#ef4444', success: '#22c55e', warning: '#f59e0b' },
  'cyber-soft': { scheme: 'dark', bg: '#0d1117', surface: '#161b27', surface2: '#1c2333', border: '#21293d', primary: '#818cf8', accent: '#38bdf8', text: '#c9d1d9', muted: '#8b99ae', danger: '#f87171', success: '#4ade80', warning: '#fbbf24' },
  light: { scheme: 'light', bg: '#f8fafc', surface: '#ffffff', surface2: '#f1f5f9', border: '#e2e8f0', primary: '#6366f1', accent: '#0ea5e9', text: '#0f172a', muted: '#64748b', danger: '#dc2626', success: '#16a34a', warning: '#d97706' },
  dusk: { scheme: 'dark', bg: '#1f2d42', surface: '#273652', surface2: '#2f4060', border: '#3d5270', primary: '#818cf8', accent: '#38bdf8', text: '#dce8f5', muted: '#6d8fa8', danger: '#f87171', success: '#4ade80', warning: '#fbbf24' },
  matrix: { scheme: 'dark', bg: '#000a00', surface: '#060f06', surface2: '#0c180c', border: '#163316', primary: '#00c41e', accent: '#39ff14', text: '#e0fce0', muted: '#4d8f4d', danger: '#ff4444', success: '#00ff41', warning: '#44aa00' },
  'cyber-human': { scheme: 'dark', bg: '#150b28', surface: '#1f1040', surface2: '#29165a', border: '#422580', primary: '#e040fb', accent: '#00e5ff', text: '#f0e6ff', muted: '#a77dc5', danger: '#ff4081', success: '#69ff47', warning: '#ffab40' },
  'stranger-things': { scheme: 'dark', bg: '#0c0919', surface: '#14102a', surface2: '#1e1840', border: '#382a65', primary: '#e84820', accent: '#b8ff00', text: '#f0ead8', muted: '#7a6e90', danger: '#ff2020', success: '#6dff30', warning: '#ff9900' },
  'le-art': { scheme: 'light', bg: '#f6f1fb', surface: '#fdfbff', surface2: '#efe4fa', border: '#ddd0ef', primary: '#a855f7', accent: '#3b82f6', text: '#2a1f3d', muted: '#8577a3', danger: '#f43f5e', success: '#22c55e', warning: '#f59e0b' },
}
const CARTUM_IDS = Object.keys(CARTUM)
/** f43: temas oscuros aclarados por comodidad. bg, surface, surface-2, border y muted dejan de ser exactos de Cartum. */
const COMFORT_IDS = ['dark', 'cyber-soft', 'matrix', 'cyber-human', 'stranger-things']
/** Dusk conserva los fondos de Cartum; solo su muted se aclara para el contraste. */
const EXACT_BACKGROUND_IDS = CARTUM_IDS.filter((id) => !COMFORT_IDS.includes(id))
const LIGHT_IDS = CARTUM_IDS.filter((id) => CARTUM[id].scheme === 'light')

function fakeStorage(seed: Record<string, string> = {}): StorageBackend & { data: Map<string, string> } {
  const data = new Map(Object.entries(seed))
  return {
    data,
    getItem: (k: string) => (data.has(k) ? (data.get(k) as string) : null),
    setItem: (k: string, v: string) => { data.set(k, v) },
    removeItem: (k: string) => { data.delete(k) },
  }
}

beforeEach(() => {
  setPersistence(true)
  setStorageBackend(null)
})

const token = (id: string, name: string) => resolveToken(themeTokens(id), name)?.toLowerCase()

test('el registro tiene los 8 temas de Cartum ademas de los 2 de siempre, con el esquema de Cartum', () => {
  assert.equal(THEME_IDS.length, 10)
  assert.deepEqual([...THEME_IDS].slice(0, 2), ['crew-dragon', 'light-clean'])
  assert.equal(DEFAULT_THEME, 'crew-dragon')
  for (const id of CARTUM_IDS) {
    assert.ok(THEME_IDS.includes(id as never), id)
    assert.equal(THEMES[id as keyof typeof THEMES].colorScheme, CARTUM[id].scheme, id)
  }
})

test('fidelidad: primary y text de Cartum en los 8 temas; fondos y borde exactos en los claros y en Dusk; muted exacto en los claros', () => {
  for (const id of CARTUM_IDS) {
    const c = CARTUM[id]
    assert.equal(token(id, '--color-accent'), c.primary, `${id} primary como acento`)
    assert.equal(token(id, '--color-text-primary'), c.text, `${id} text`)
    assert.equal(token(id, '--color-text-label'), token(id, '--color-text-muted'), `${id} la etiqueta usa el muted`)
  }
  for (const id of EXACT_BACKGROUND_IDS) {
    const c = CARTUM[id]
    assert.equal(token(id, '--color-bg-base'), c.bg, `${id} bg`)
    assert.equal(token(id, '--color-bg-surface'), c.surface, `${id} surface`)
    assert.equal(token(id, '--color-bg-elevated'), c.surface2, `${id} surface-2`)
    assert.equal(token(id, '--color-border-default'), c.border, `${id} border`)
  }
  for (const id of LIGHT_IDS) assert.equal(token(id, '--color-text-muted'), CARTUM[id].muted, `${id} muted`)
})

test('f43: los 5 temas oscuros aclarados conservan el matiz de Cartum y quedan en el rango de luminosidad', () => {
  const layers = [['bg', '--color-bg-base'], ['surface', '--color-bg-surface'], ['surface2', '--color-bg-elevated'], ['border', '--color-border-default']] as const
  for (const id of COMFORT_IDS) {
    const c = CARTUM[id]
    const surfaceSat = toHsl(c.surface).s
    for (const [key, name] of layers) {
      const now = toHsl(token(id, name) as string)
      const was = toHsl(c[key])
      // El matiz de Cartum, con 6 grados de tolerancia (el bg de Matrix de Cartum es casi negro: su matiz sigue siendo 120)
      assert.ok(hueDistance(now.h, was.h) <= 6, `${id} ${key}: matiz ${now.h.toFixed(0)} contra ${was.h.toFixed(0)} de Cartum`)
      // Saturacion parecida: entre 0.6 y 1.25 veces la de la superficie de Cartum (el bg de Cartum es tan oscuro que su S no dice nada)
      assert.ok(now.s >= surfaceSat * 0.6 && now.s <= surfaceSat * 1.25, `${id} ${key}: saturacion ${now.s.toFixed(0)} contra ${surfaceSat.toFixed(0)} de Cartum`)
    }
    const bg = toHsl(token(id, '--color-bg-base') as string).l
    const surface = toHsl(token(id, '--color-bg-surface') as string).l
    const elevated = toHsl(token(id, '--color-bg-elevated') as string).l
    assert.ok(bg >= 14.5 && bg <= 19.5, `${id}: bg L ${bg.toFixed(1)} fuera de 15 a 19`)
    assert.ok(surface - bg >= 4.5 && surface - bg <= 7.5, `${id}: surface debe subir 5 a 7 puntos sobre bg (${(surface - bg).toFixed(1)})`)
    assert.ok(elevated - surface >= 3.5 && elevated - surface <= 6.5, `${id}: elevated debe subir 4 a 6 puntos sobre surface (${(elevated - surface).toFixed(1)})`)
    assert.ok(bg > toHsl(c.bg).l, `${id}: el fondo debe ser mas claro que el de Cartum`)
    assert.ok(contrastRatio(token(id, '--color-border-default') as string, token(id, '--color-bg-surface') as string) >= 1.6, `${id}: border poco separado de surface`)
  }
})

test('f43: Dusk conserva su fondo y es la referencia de comodidad: ningun oscuro aclarado supera su luminosidad', () => {
  const dusk = toHsl(CARTUM.dusk.bg).l
  for (const id of COMFORT_IDS) assert.ok(toHsl(token(id, '--color-bg-base') as string).l <= dusk, id)
})

test('fidelidad: danger, success y warning de Cartum son los estados cancelado, completado y pendiente (y sus tokens de uso)', () => {
  for (const id of CARTUM_IDS) {
    const c = CARTUM[id]
    assert.equal(token(id, '--color-status-cancelled'), c.danger, `${id} danger`)
    assert.equal(token(id, '--color-danger'), c.danger, `${id} --color-danger`)
    assert.equal(token(id, '--color-status-completed'), c.success, `${id} success`)
    assert.equal(token(id, '--color-success'), c.success, `${id} --color-success`)
    assert.equal(token(id, '--color-status-pending'), c.warning, `${id} warning`)
    assert.equal(token(id, '--color-warning'), c.warning, `${id} --color-warning`)
  }
})

test('el accent de Cartum alimenta el color del piso y las chispas; el registro y el preview usan el primary', () => {
  for (const id of CARTUM_IDS) {
    const dark = CARTUM[id].scheme === 'dark'
    const grid = token(id, '--color-grid')
    const sparkB = token(id, '--spark-b')
    if (dark) {
      assert.equal(grid, CARTUM[id].accent, `${id} piso`)
      assert.equal(sparkB, CARTUM[id].accent, `${id} chispa b`)
      assert.equal(token(id, '--arg-command'), CARTUM[id].accent, `${id} comando`)
    } else {
      assert.ok(grid && sparkB && token(id, '--arg-command'), id)
    }
    assert.equal(THEMES[id as keyof typeof THEMES].preview.accent.toLowerCase(), CARTUM[id].primary, `${id} preview`)
    if (!COMFORT_IDS.includes(id)) assert.equal(THEMES[id as keyof typeof THEMES].preview.bg.toLowerCase(), CARTUM[id].bg, `${id} preview bg`)
  }
  assert.equal(token('stranger-things', '--color-status-active'), '#b8ff00', 'el segundo acento de Stranger Things es el estado activo')
  assert.equal(token('le-art', '--spark-c'), '#34d399', 'el verde de Le\'Art va a las chispas')
})

test('los temas claros copian las reglas de controles nativos de light-clean y los oscuros no', () => {
  for (const id of CARTUM_IDS) {
    const css = readCss(join(STYLES_DIR, 'themes', `${id}.css`))
    const hasLightRules = css.includes(`.theme-${id} input[type="date"].field-input { color-scheme: light; }`) && css.includes(`.theme-${id} .field-select { color-scheme: light; }`)
    assert.equal(hasLightRules, CARTUM[id].scheme === 'light', id)
    assert.match(css, new RegExp(`\\.theme-${id}\\s*\\{\\s*color-scheme:\\s*${CARTUM[id].scheme};`))
  }
})

test('los overrides de tema claro de los componentes cubren los 3 temas claros', () => {
  const light = ['light-clean', 'light', 'le-art']
  const files = ['molecules/tooltip.css', 'organisms/orders.css', 'organisms/wallet.css']
  for (const file of files) {
    const css = readCss(join(STYLES_DIR, file))
    const selectors = [...css.matchAll(/\.theme-([a-z-]+)\s/g)].map((m) => m[1])
    for (const id of light) assert.ok(selectors.includes(id), `${file} no cubre .theme-${id}`)
    for (const id of selectors) assert.ok(light.includes(id), `${file} tiene un override de un tema no claro: ${id}`)
  }
})

test('ningun archivo de tema ni de pantalla de temas lleva em dash', () => {
  const files = [...listCssFiles(join(STYLES_DIR, 'themes')), join(PKG_ROOT, 'src', 'lib', 'themes.ts'), join(PKG_ROOT, 'src', 'i18n', 'en.ts'), join(PKG_ROOT, 'src', 'i18n', 'es.ts')]
  for (const file of files) assert.equal(readFileSync(file, 'utf8').includes('\u2014'), false, file)
})

test('etiquetas: nombres de Cartum en en, y Dark y Light traducidos en es', () => {
  const names = { dark: 'Dark', 'cyber-soft': 'Cyber Soft', light: 'Light', dusk: 'Dusk', matrix: 'Matrix', 'cyber-human': 'Cyber Human', 'stranger-things': 'Stranger Things', 'le-art': "Le'Art" }
  const enT = en.settings.themes as Record<string, string>
  const esT = es.settings.themes as Record<string, string>
  for (const [id, name] of Object.entries(names)) assert.equal(enT[id], name, `en ${id}`)
  for (const [id, name] of Object.entries({ ...names, dark: 'Oscuro', light: 'Claro' })) assert.equal(esT[id], name, `es ${id}`)
  assert.deepEqual(Object.keys(enT).sort(), Object.keys(esT).sort())
  // f43: ademas de un nombre por tema, `default` es el texto de la insignia del tema por defecto
  assert.deepEqual(Object.keys(enT).filter((k) => k !== 'default').sort(), [...THEME_IDS].sort())
  assert.equal(enT.default, 'Chat default theme')
  assert.equal(esT.default, 'Tema por defecto del chat')
})

test('normalizeTheme y parseTheme aceptan los ids nuevos; el alias viejo, lo raro y lo nulo siguen cayendo al defecto', () => {
  for (const id of CARTUM_IDS) {
    assert.equal(isThemeId(id), true, id)
    assert.equal(normalizeTheme(id), id)
    assert.equal(normalizeTheme(` ${id} `), id)
    assert.equal(parseTheme(id), id)
  }
  assert.equal(normalizeTheme('dark-dragon'), 'crew-dragon')
  for (const bad of ['Dark', 'LE-ART', "le'art", 'cartum', 'stranger_things', null, undefined, 3, {}, [], 'toString']) {
    assert.equal(normalizeTheme(bad), DEFAULT_THEME, String(bad))
    assert.equal(parseTheme(bad), null, String(bad))
  }
})

test('el tema se lee y se escribe en suportum:theme con los ids nuevos', () => {
  for (const id of CARTUM_IDS) {
    const s = fakeStorage({ [STORAGE_KEYS.theme]: id })
    setStorageBackend(s)
    assert.equal(resolveInitialTheme(undefined), id)
    assert.equal(resolveInitialTheme('crew-dragon'), id, 'la eleccion personal en cache manda sobre la prop (f46)')
    assert.equal(storeTheme(id as ThemeId), id)
    assert.equal(s.data.get(STORAGE_KEYS.theme), id)
  }
  setStorageBackend(fakeStorage({ [STORAGE_KEYS.theme]: 'le-art' }))
  assert.equal(resolveInitialTheme(undefined, false), 'crew-dragon', 'persist apagado no lee')
})

test('el selector con 10 temas: flechas dan la vuelta, Inicio y Fin saltan a los extremos', () => {
  const n = THEME_IDS.length
  assert.equal(n, 10)
  assert.equal(stepIndex(n, 0, 'ArrowLeft'), 9)
  assert.equal(stepIndex(n, 9, 'ArrowRight'), 0)
  assert.equal(stepIndex(n, 9, 'ArrowDown'), 0)
  assert.equal(stepIndex(n, 0, 'ArrowUp'), 9)
  assert.equal(stepIndex(n, 4, 'ArrowRight'), 5)
  assert.equal(stepIndex(n, 4, 'ArrowLeft'), 3)
  assert.equal(stepIndex(n, 5, 'Home'), 0)
  assert.equal(stepIndex(n, 5, 'End'), 9)
  // Recorrer todo el grupo con la flecha pasa por los 10 temas una vez
  const seen = new Set<number>()
  let at = 0
  for (let i = 0; i < n; i++) { seen.add(at); at = stepIndex(n, at, 'ArrowRight') ?? at }
  assert.equal(seen.size, n)
  assert.equal(at, 0)
})

test('ThemePicker pinta una tarjeta por tema del registro y ThemeProvider aplica la clase theme-<id>', () => {
  const picker = readFileSync(join(PKG_ROOT, 'src', 'organisms', 'ThemePicker.tsx'), 'utf8')
  assert.ok(picker.includes('THEME_IDS.map') && picker.includes("e.key") && picker.includes('stepIndex(THEME_IDS.length'))
  const provider = readFileSync(join(PKG_ROOT, 'src', 'providers', 'ThemeProvider.tsx'), 'utf8')
  assert.ok(provider.includes('className={`theme-${theme}`}'))
  for (const id of THEME_IDS) {
    assert.ok(readCss(join(STYLES_DIR, 'themes', `${id}.css`)).includes(`.theme-${id} {`), `${id} define .theme-${id}`)
  }
})

test('la cuadricula de temas es de 2 columnas y la tarjeta recorta el nombre largo (movil y escritorio)', () => {
  const settings = readCss(join(STYLES_DIR, 'molecules', 'settings.css'))
  assert.match(settings, /\.settings-theme-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/)
  const card = readCss(join(STYLES_DIR, 'molecules', 'theme-card.css'))
  assert.match(card, /\.theme-card__name\s*\{[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/)
  assert.match(card, /\.theme-card\s*\{[^}]*min-width:\s*0/)
})

test('f43: la insignia de tema por defecto sale de DEFAULT_THEME y solo la lleva esa tarjeta', () => {
  assert.deepEqual(THEME_IDS.filter((id) => isDefaultTheme(id)), [DEFAULT_THEME])
  const card = readFileSync(join(PKG_ROOT, 'src', 'molecules', 'ThemeCard.tsx'), 'utf8')
  assert.ok(card.includes('isDefaultTheme(themeId, defaultTheme)') && card.includes("BadgeCheck") && card.includes("t('settings.themes.default')"))
  assert.equal(card.includes('crew-dragon'), false, 'la tarjeta no codifica el tema por defecto')
  assert.match(card, /\{isDefault && \(/)
  assert.match(card, /<BadgeCheck[^>]*aria-hidden="true"/)
  assert.match(card, /className="sr-only">\{t\('settings\.themes\.default'\)\}/)
  assert.match(card, /title=\{t\('settings\.themes\.default'\)\}/)
  const css = readCss(join(STYLES_DIR, 'molecules', 'theme-card.css'))
  assert.match(css, /\.theme-card__default\s*\{[^}]*color:\s*var\(--color-accent\)/)
  assert.match(css, /\.theme-card__title\s*\{[^}]*min-width:\s*0/)
})
