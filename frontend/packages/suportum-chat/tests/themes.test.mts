// Registro de temas (f35): ids, alias heredado `dark-dragon`, normalizacion de valores raros y lectura/escritura del tema guardado.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  DEFAULT_THEME,
  THEME_IDS,
  THEMES,
  isThemeId,
  normalizeTheme,
  parseTheme,
} from '../src/lib/themes.ts'
import { resolveInitialTheme, storeTheme } from '../src/lib/themeStorage.ts'
import {
  LEGACY_KEYS,
  STORAGE_KEYS,
  setPersistence,
  setStorageBackend,
  type StorageBackend,
} from '../src/lib/safeStorage.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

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

test('el registro tiene los 10 temas en orden (crew-dragon por defecto), y cada entrada es coherente', () => {
  assert.deepEqual([...THEME_IDS], ['crew-dragon', 'light-clean', 'dark', 'cyber-soft', 'dusk', 'matrix', 'cyber-human', 'stranger-things', 'light', 'le-art'])
  assert.equal(DEFAULT_THEME, 'crew-dragon')
  for (const id of THEME_IDS) {
    const def = THEMES[id]
    assert.equal(def.id, id)
    assert.equal(def.labelKey, `settings.themes.${id}`)
    assert.ok(def.colorScheme === 'dark' || def.colorScheme === 'light')
    for (const color of [def.preview.bg, def.preview.surface, def.preview.accent, def.preview.text, def.noteSurface]) {
      assert.match(color, /^#[0-9a-fA-F]{6}$/, `${id} ${color}`)
    }
  }
})

test('los colores de vista previa de Crew Dragon son los reales del tema', () => {
  assert.deepEqual(THEMES['crew-dragon'].preview, { bg: '#030B3A', surface: '#0A1E72', accent: '#4FC3FF', text: '#ffffff' })
  assert.equal(THEMES['crew-dragon'].colorScheme, 'dark')
  assert.equal(THEMES['light-clean'].colorScheme, 'light')
})

test('isThemeId solo acepta ids actuales (el alias va por normalizeTheme)', () => {
  assert.equal(isThemeId('crew-dragon'), true)
  assert.equal(isThemeId('light-clean'), true)
  assert.equal(isThemeId('dark-dragon'), false)
  for (const bad of ['', 'Crew-Dragon', 'x', null, undefined, 5, {}, [], 'toString', '__proto__']) assert.equal(isThemeId(bad), false, String(bad))
})

test('normalizeTheme: el id viejo da crew-dragon, los actuales se conservan, lo raro cae al defecto y nunca lanza', () => {
  assert.equal(normalizeTheme('dark-dragon'), 'crew-dragon')
  assert.equal(normalizeTheme('crew-dragon'), 'crew-dragon')
  assert.equal(normalizeTheme('light-clean'), 'light-clean')
  assert.equal(normalizeTheme('  dark-dragon '), 'crew-dragon')
  for (const bad of ['', 'DARK-DRAGON', 'Dark', 'LIGHT', 'theme-crew-dragon', null, undefined, 0, 1, true, {}, [], () => 1, 'toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    assert.equal(normalizeTheme(bad), DEFAULT_THEME, String(bad))
  }
})

test('parseTheme: igual que normalizeTheme pero devuelve null si no hay tema reconocible', () => {
  assert.equal(parseTheme('dark-dragon'), 'crew-dragon')
  assert.equal(parseTheme('light-clean'), 'light-clean')
  for (const bad of ['', 'x', null, undefined, 3, {}, 'toString', '__proto__']) assert.equal(parseTheme(bad), null, String(bad))
})

test('toda etiqueta del registro existe en es y en, y Crew Dragon se llama igual en los dos', () => {
  for (const id of THEME_IDS) {
    assert.equal(typeof (en.settings.themes as Record<string, string>)[id], 'string', `en ${id}`)
    assert.equal(typeof (es.settings.themes as Record<string, string>)[id], 'string', `es ${id}`)
  }
  assert.equal(en.settings.themes['crew-dragon'], 'Crew Dragon')
  assert.equal(es.settings.themes['crew-dragon'], 'Crew Dragon')
  assert.equal('dark-dragon' in en.settings.themes, false)
  assert.equal('dark-dragon' in es.settings.themes, false)
})

test('resolveInitialTheme (f46): la cache personal manda sobre el proyecto y la prop; sin cache rigen proyecto, prop (el id viejo vale) y defecto', () => {
  setStorageBackend(fakeStorage({ [STORAGE_KEYS.theme]: 'light-clean' }))
  assert.equal(resolveInitialTheme('crew-dragon'), 'light-clean')
  assert.equal(resolveInitialTheme('dark-dragon', undefined, 'matrix'), 'light-clean')
  assert.equal(resolveInitialTheme(undefined), 'light-clean')
  assert.equal(resolveInitialTheme('raro'), 'light-clean')
  setStorageBackend(fakeStorage())
  assert.equal(resolveInitialTheme('dark-dragon'), 'crew-dragon')
  assert.equal(resolveInitialTheme('light', undefined, 'matrix'), 'matrix')
  assert.equal(resolveInitialTheme('light'), 'light')
  assert.equal(resolveInitialTheme(undefined), 'crew-dragon')
})

test('resolveInitialTheme lee el id viejo guardado como el nuevo, tambien desde la clave heredada', () => {
  setStorageBackend(fakeStorage({ [STORAGE_KEYS.theme]: 'dark-dragon' }))
  assert.equal(resolveInitialTheme(undefined), 'crew-dragon')
  setStorageBackend(fakeStorage({ [LEGACY_KEYS.theme]: 'dark-dragon' }))
  assert.equal(resolveInitialTheme(undefined), 'crew-dragon')
})

test('resolveInitialTheme: sin nada guardado, valor raro o storage apagado da el tema por defecto', () => {
  setStorageBackend(fakeStorage())
  assert.equal(resolveInitialTheme(undefined), 'crew-dragon')
  setStorageBackend(fakeStorage({ [STORAGE_KEYS.theme]: 'otro' }))
  assert.equal(resolveInitialTheme(undefined), 'crew-dragon')
  setStorageBackend(fakeStorage({ [STORAGE_KEYS.theme]: 'light-clean' }))
  assert.equal(resolveInitialTheme(undefined, false), 'crew-dragon')
})

test('storeTheme escribe siempre el id nuevo y devuelve el aplicado', () => {
  const s = fakeStorage()
  setStorageBackend(s)
  assert.equal(storeTheme('dark-dragon'), 'crew-dragon')
  assert.equal(s.data.get(STORAGE_KEYS.theme), 'crew-dragon')
  assert.equal(storeTheme('light-clean'), 'light-clean')
  assert.equal(s.data.get(STORAGE_KEYS.theme), 'light-clean')
})

test('storeTheme con persist apagado no escribe pero devuelve el tema', () => {
  const s = fakeStorage()
  setStorageBackend(s)
  assert.equal(storeTheme('light-clean', false), 'light-clean')
  assert.equal(s.data.size, 0)
})
