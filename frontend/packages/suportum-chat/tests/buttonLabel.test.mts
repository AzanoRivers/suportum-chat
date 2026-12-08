// Etiqueta del boton de chat aplicada de verdad (f37): precedencia (proyecto, prop, defecto), marca publica con `button_label`
// (cache, fallo, backend viejo), actualizacion en vivo al guardar Ajustes y textos es y en. Los componentes TSX no se importan en
// Node: su cableado se verifica sobre la fuente.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { beforeEach, test } from 'node:test'
import {
  BRANDING_WAIT_MS,
  BUTTON_LABEL_LIMIT,
  isBrandingReady,
  parseButtonLabel,
  resolveButtonLabel,
} from '../src/lib/buttonLabel.ts'
import {
  getCachedBranding,
  loadBranding,
  parseBranding,
  resetBrandingCache,
  setCachedButtonLabel,
  subscribeBranding,
} from '../src/lib/brandingStore.ts'
import { BUTTON_LABEL_MAX } from '../src/lib/appearanceUi.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

const src = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const API = 'https://chat.example.test'
const DEFAULT = 'Chat - Suportum'

function fakeFetch(body: unknown, calls: string[] = []) {
  return (url: string) => {
    calls.push(url)
    return Promise.resolve({ json: () => Promise.resolve(body) })
  }
}

beforeEach(() => resetBrandingCache())

test('precedencia: etiqueta del proyecto, luego la prop del sitio, luego el defecto', () => {
  assert.equal(resolveButtonLabel('Ayuda', 'Prop', DEFAULT), 'Ayuda')
  assert.equal(resolveButtonLabel(null, 'Prop', DEFAULT), 'Prop')
  assert.equal(resolveButtonLabel(null, undefined, DEFAULT), DEFAULT)
  assert.equal(resolveButtonLabel(undefined, undefined, DEFAULT), DEFAULT)
})

test('precedencia: vacios, espacios y valores que no son texto cuentan como "no hay"', () => {
  assert.equal(resolveButtonLabel('', 'Prop', DEFAULT), 'Prop')
  assert.equal(resolveButtonLabel('   ', 'Prop', DEFAULT), 'Prop')
  assert.equal(resolveButtonLabel('', '', DEFAULT), DEFAULT)
  assert.equal(resolveButtonLabel('  ', '   ', DEFAULT), DEFAULT)
  assert.equal(resolveButtonLabel(42, { a: 1 }, DEFAULT), DEFAULT)
  assert.equal(resolveButtonLabel('  Ayuda  ', 'Prop', DEFAULT), 'Ayuda')
  assert.equal(resolveButtonLabel(null, '  Prop  ', DEFAULT), 'Prop')
})

test('parseButtonLabel recorta y limita a 60 caracteres, igual que el backend', () => {
  assert.equal(BUTTON_LABEL_LIMIT, 60)
  assert.equal(BUTTON_LABEL_LIMIT, BUTTON_LABEL_MAX)
  assert.equal(parseButtonLabel('a'.repeat(61)), 'a'.repeat(60))
  assert.equal(parseButtonLabel('a'.repeat(60)), 'a'.repeat(60))
  assert.equal(parseButtonLabel(null), null)
  assert.equal(parseButtonLabel(undefined), null)
  assert.equal(parseButtonLabel(''), null)
})

test('isBrandingReady: lista al resolver la marca o al agotar la espera de 1500 ms', () => {
  assert.equal(BRANDING_WAIT_MS, 1500)
  assert.equal(isBrandingReady(true, false), false)
  assert.equal(isBrandingReady(false, false), true)
  assert.equal(isBrandingReady(true, true), true)
})

test('parseBranding lee button_label y tolera un backend viejo que no lo manda', () => {
  assert.deepEqual(
    parseBranding(API, { logo_url: '/uploads/l.webp', project_name: 'Acme', button_label: ' Ayuda ' }),
    { logoUrl: `${API}/uploads/l.webp`, projectName: 'Acme', buttonLabel: 'Ayuda', position: null, homeTitle: null, theme: null, buttonStyle: null },
  )
  assert.deepEqual(parseBranding(API, { logo_url: null, project_name: null, button_label: null }), { logoUrl: null, projectName: null, buttonLabel: null, position: null, homeTitle: null, theme: null, buttonStyle: null })
  assert.deepEqual(parseBranding(API, { logo_url: null, project_name: 'Acme' }), { logoUrl: null, projectName: 'Acme', buttonLabel: null, position: null, homeTitle: null, theme: null, buttonStyle: null })
  assert.equal(parseBranding(API, { button_label: '   ' }).buttonLabel, null)
  assert.equal(parseBranding(API, { button_label: 7 }).buttonLabel, null)
  assert.equal(parseBranding(API, { button_label: 'x'.repeat(80) }).buttonLabel, 'x'.repeat(60))
  assert.deepEqual(parseBranding(API, null), { logoUrl: null, projectName: null, buttonLabel: null, position: null, homeTitle: null, theme: null, buttonStyle: null })
  assert.deepEqual(parseBranding(API, 'texto'), { logoUrl: null, projectName: null, buttonLabel: null, position: null, homeTitle: null, theme: null, buttonStyle: null })
})

test('loadBranding: pide /setup/branding una sola vez y cachea (tambien en paralelo)', async () => {
  const calls: string[] = []
  const f = fakeFetch({ logo_url: null, project_name: 'Acme', button_label: 'Ayuda' }, calls)
  const [a, b] = await Promise.all([loadBranding(API, '', f), loadBranding(API, '', f)])
  const c = await loadBranding(API, '', f)
  assert.deepEqual(calls, [`${API}/api/v1/setup/branding`])
  assert.equal(a.buttonLabel, 'Ayuda')
  assert.equal(b, a)
  assert.equal(c, a)
  assert.equal(getCachedBranding(API)?.buttonLabel, 'Ayuda')
})

test('loadBranding: si la peticion falla el resultado es una marca vacia, sin lanzar', async () => {
  const rejected = await loadBranding(API, '', () => Promise.reject(new Error('red')))
  assert.deepEqual(rejected, { logoUrl: null, projectName: null, buttonLabel: null, position: null, homeTitle: null, theme: null, buttonStyle: null })
  resetBrandingCache()
  const badJson = await loadBranding(API, '', () => Promise.resolve({ json: () => Promise.reject(new Error('json')) }))
  assert.equal(badJson.buttonLabel, null)
  resetBrandingCache()
  const sync = await loadBranding(API, '', () => { throw new Error('sync') })
  assert.equal(sync.buttonLabel, null)
  // Con la marca vacia el boton usa la prop o el defecto.
  assert.equal(resolveButtonLabel(sync.buttonLabel, 'Prop', DEFAULT), 'Prop')
  assert.equal(resolveButtonLabel(sync.buttonLabel, undefined, DEFAULT), DEFAULT)
})

test('loadBranding con un backend viejo sin button_label: usa prop o defecto', async () => {
  const data = await loadBranding(API, '', fakeFetch({ logo_url: null, project_name: 'Acme' }))
  assert.equal(data.buttonLabel, null)
  assert.equal(resolveButtonLabel(data.buttonLabel, undefined, DEFAULT), DEFAULT)
})

test('cada apiUrl tiene su propia cache', async () => {
  await loadBranding(API, '', fakeFetch({ button_label: 'Uno' }))
  await loadBranding('https://otro.example.test', '', fakeFetch({ button_label: 'Dos' }))
  assert.equal(getCachedBranding(API)?.buttonLabel, 'Uno')
  assert.equal(getCachedBranding('https://otro.example.test')?.buttonLabel, 'Dos')
})

test('guardar la etiqueta actualiza la cache y avisa a los suscritos (sin recargar)', async () => {
  await loadBranding(API, '', fakeFetch({ logo_url: null, project_name: 'Acme', button_label: 'Vieja' }))
  let notified = 0
  const off = subscribeBranding(() => { notified++ })
  setCachedButtonLabel(API, '', '  Nueva  ')
  assert.equal(getCachedBranding(API)?.buttonLabel, 'Nueva')
  assert.equal(getCachedBranding(API)?.projectName, 'Acme')
  assert.equal(notified, 1)
  setCachedButtonLabel(API, '', 'Nueva')
  assert.equal(notified, 1, 'sin cambio no avisa')
  setCachedButtonLabel(API, '', '')
  assert.equal(getCachedBranding(API)?.buttonLabel, null, 'vaciar vuelve al defecto')
  assert.equal(notified, 2)
  setCachedButtonLabel(API, '', undefined)
  assert.equal(notified, 2)
  off()
  setCachedButtonLabel(API, '', 'Otra')
  assert.equal(notified, 2, 'tras retirar el aviso no llega nada')
})

test('guardar sin marca cacheada para ese apiUrl no crea entradas', () => {
  setCachedButtonLabel(API, '', 'Algo')
  assert.equal(getCachedBranding(API), undefined)
})

test('textos: defecto "Chat - Suportum" en es y en, widget.support no cambia (lo usa el titulo de OsShell)', () => {
  assert.equal(en.widget.defaultButtonLabel, DEFAULT)
  assert.equal(es.widget.defaultButtonLabel, DEFAULT)
  assert.equal(en.widget.support, 'Support')
  assert.equal(es.widget.support, 'Soporte')
  for (const lang of [en, es]) {
    assert.equal(lang.settings.appearance.hints.buttonLabel.includes('{default}'), true)
    assert.equal(lang.settings.appearance.hints.buttonLabel.includes('{max}'), true)
    assert.equal(JSON.stringify([lang.widget, lang.settings.appearance]).includes(String.fromCharCode(0x2014)), false)
  }
})

test('cableado: el boton usa la precedencia, Ajustes muestra el defecto y al guardar se actualiza la cache', () => {
  const widget = src('templates/FloatingWidget.tsx')
  assert.ok(widget.includes("useButtonLabel(apiUrl, buttonLabel, t('widget.defaultButtonLabel'))"))
  assert.equal(widget.includes("buttonLabel ?? t('widget.support')"), false)
  assert.equal(widget.split('label={label}').length - 1, 2, 'boton cerrado y restaurado usan la misma etiqueta')
  assert.ok(widget.includes('mini-bar__label--pending'))

  const field = src('molecules/ButtonLabelField.tsx')
  assert.ok(field.includes('placeholder={defaultLabel}'))
  assert.ok(field.includes("previewLabel(value, defaultLabel)"))
  assert.equal(field.includes('widget.support'), false)

  const settings = src('hooks/useProjectSettings.ts')
  assert.ok(settings.includes('setCachedButtonLabel(apiUrl, brandingKey'))

  const hook = src('hooks/useProjectBrandingPublic.ts')
  assert.ok(hook.includes('buttonLabel'))
  assert.ok(hook.includes('subscribeBranding'))
})

test('aislamiento f19: la marca solo pide al apiUrl del widget, sin cookies ni almacenamiento', () => {
  const store = src('lib/brandingStore.ts')
  assert.equal(/localStorage|sessionStorage|document\.cookie|credentials/.test(store), false)
  assert.ok(store.includes('`${apiUrl}/api/v1/setup/branding${apiKey ?'))
})
