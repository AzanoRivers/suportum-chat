// Titulo personalizable de la pantalla de inicio (f44): funciones puras (parseo con basura, limite, resolucion por idioma, validacion y
// cuerpo del PATCH), marca publica con y sin `home_title` (backend viejo), actualizacion en vivo al guardar Ajustes, cableado de la
// cabecera y del formulario (verificado sobre la fuente: los TSX no se importan en Node) y textos es y en simetricos.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { beforeEach, test } from 'node:test'
import {
  HOME_TITLE_LIMIT,
  buildHomeTitlePayload,
  cleanHomeTitle,
  draftFromHomeTitle,
  hasHomeTitleIssues,
  homeTitleIssue,
  homeTitleIssueKey,
  homeTitleLength,
  homeTitleTone,
  parseHomeTitle,
  resolveHomeTitle,
  sameHomeTitle,
  validateHomeTitle,
} from '../src/lib/homeTitle.ts'
import { counterTone } from '../src/lib/roleNames.ts'
import {
  getCachedBranding,
  loadBranding,
  parseBranding,
  resetBrandingCache,
  setCachedHomeTitle,
  subscribeBranding,
} from '../src/lib/brandingStore.ts'
import { fillTemplate } from '../src/lib/template.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

const src = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const API = 'https://chat.example.test'
const EM_DASH = String.fromCharCode(0x2014)

function fakeFetch(body: unknown) {
  return () => Promise.resolve({ json: () => Promise.resolve(body) })
}

beforeEach(() => resetBrandingCache())

// ── lib/homeTitle ──────────────────────────────────────────────────

test('limite de 30 caracteres, igual que el backend', () => {
  assert.equal(HOME_TITLE_LIMIT, 30)
})

test('cleanHomeTitle recorta, limita a 30 y descarta vacios y valores que no son texto', () => {
  assert.equal(cleanHomeTitle('  Ayuda  '), 'Ayuda')
  assert.equal(cleanHomeTitle('a'.repeat(30)), 'a'.repeat(30))
  assert.equal(cleanHomeTitle('a'.repeat(31)), 'a'.repeat(30))
  assert.equal(cleanHomeTitle(''), null)
  assert.equal(cleanHomeTitle('   '), null)
  for (const junk of [null, undefined, 7, true, {}, [], ['x'], () => 'x', Symbol('x')]) assert.equal(cleanHomeTitle(junk), null)
  // Un emoji cuenta como un caracter.
  assert.equal(cleanHomeTitle('\u{1F600}'.repeat(31)), '\u{1F600}'.repeat(30))
})

test('parseHomeTitle lee {es, en} y tolera basura y un backend viejo sin el campo', () => {
  assert.deepEqual(parseHomeTitle({ es: ' Ayuda ', en: 'Help' }), { es: 'Ayuda', en: 'Help' })
  assert.deepEqual(parseHomeTitle({ es: 'Ayuda', en: null }), { es: 'Ayuda', en: null })
  assert.deepEqual(parseHomeTitle({ es: '', en: '  Help ' }), { es: null, en: 'Help' })
  assert.deepEqual(parseHomeTitle({ es: 'Ayuda' }), { es: 'Ayuda', en: null })
  assert.deepEqual(parseHomeTitle({ es: 3, en: { a: 1 }, fr: 'Aide' }), null)
  assert.equal(parseHomeTitle({ es: null, en: null }), null)
  assert.equal(parseHomeTitle({ es: '  ', en: '' }), null)
  assert.equal(parseHomeTitle({}), null)
  for (const junk of [null, undefined, 'texto', 42, true, [], ['Ayuda'], () => ({ es: 'x' })]) assert.equal(parseHomeTitle(junk), null)
  assert.deepEqual(parseHomeTitle({ es: 'x'.repeat(40), en: null }), { es: 'x'.repeat(30), en: null })
})

test('resolveHomeTitle: el titulo del idioma activo, o el texto por defecto', () => {
  const raw = { es: 'Ayuda', en: null }
  assert.equal(resolveHomeTitle(raw, 'es', 'Soporte'), 'Ayuda')
  assert.equal(resolveHomeTitle(raw, 'en', 'Support'), 'Support')
  assert.equal(resolveHomeTitle({ es: 'Ayuda', en: 'Help' }, 'en', 'Support'), 'Help')
  assert.equal(resolveHomeTitle(null, 'es', 'Soporte'), 'Soporte')
  assert.equal(resolveHomeTitle(undefined, 'en', 'Support'), 'Support')
  assert.equal(resolveHomeTitle({ es: '   ', en: '' }, 'es', 'Soporte'), 'Soporte')
  assert.equal(resolveHomeTitle('basura', 'es', 'Soporte'), 'Soporte')
  assert.equal(resolveHomeTitle({ es: '  Ayuda  ' }, 'es', 'Soporte'), 'Ayuda')
})

test('sameHomeTitle compara por idioma y trata null como "sin titulo"', () => {
  assert.equal(sameHomeTitle(null, null), true)
  assert.equal(sameHomeTitle({ es: 'A', en: null }, { es: 'A', en: null }), true)
  assert.equal(sameHomeTitle({ es: 'A', en: null }, { es: 'A', en: 'B' }), false)
  assert.equal(sameHomeTitle({ es: 'A', en: null }, null), false)
  assert.equal(sameHomeTitle(null, { es: 'A', en: null }), false)
})

test('draftFromHomeTitle llena las entradas con el titulo guardado y deja vacio lo demas', () => {
  assert.deepEqual(draftFromHomeTitle({ es: 'Ayuda', en: null }), { es: 'Ayuda', en: '' })
  assert.deepEqual(draftFromHomeTitle(undefined), { es: '', en: '' })
  assert.deepEqual(draftFromHomeTitle('basura'), { es: '', en: '' })
})

test('validacion: 1 a 30 caracteres, sin < ni >, sin caracteres de control; vacio es valido', () => {
  assert.equal(homeTitleIssue(''), null)
  assert.equal(homeTitleIssue('   '), null)
  assert.equal(homeTitleIssue('Ayuda'), null)
  assert.equal(homeTitleIssue('a'.repeat(30)), null)
  assert.equal(homeTitleIssue(`  ${'a'.repeat(30)}  `), null, 'se mide recortado')
  assert.equal(homeTitleIssue('a'.repeat(31)), 'tooLong')
  assert.equal(homeTitleIssue('\u{1F600}'.repeat(30)), null)
  assert.equal(homeTitleIssue('\u{1F600}'.repeat(31)), 'tooLong')
  assert.equal(homeTitleIssue('<b>Hola</b>'), 'invalidChars')
  assert.equal(homeTitleIssue('a > b'), 'invalidChars')
  assert.equal(homeTitleIssue('uno\ndos'), 'invalidChars')
  assert.equal(homeTitleIssue('uno\u0007dos'), 'invalidChars')
  const issues = validateHomeTitle({ es: 'Ayuda', en: '<x>' })
  assert.deepEqual(issues, { es: null, en: 'invalidChars' })
  assert.equal(hasHomeTitleIssues(issues), true)
  assert.equal(hasHomeTitleIssues(validateHomeTitle({ es: '', en: 'Help' })), false)
})

test('contador: normal, cerca del limite (26 o mas) y pasado (31 o mas), sin tocar el de nombres de rol', () => {
  assert.equal(homeTitleLength('  hola  '), 4)
  assert.equal(homeTitleTone('a'.repeat(25)), 'ok')
  assert.equal(homeTitleTone('a'.repeat(26)), 'near')
  assert.equal(homeTitleTone('a'.repeat(30)), 'near')
  assert.equal(homeTitleTone('a'.repeat(31)), 'over')
  // counterTone sin limite explicito conserva el de los nombres de rol (24).
  assert.equal(counterTone(19), 'ok')
  assert.equal(counterTone(20), 'near')
  assert.equal(counterTone(25), 'over')
})

test('cuerpo del PATCH: siempre los dos idiomas, recortado, y la cadena vacia viaja como null', () => {
  assert.deepEqual(buildHomeTitlePayload({ es: '  Ayuda ', en: '' }), { es: 'Ayuda', en: null })
  assert.deepEqual(buildHomeTitlePayload({ es: '', en: '' }), { es: null, en: null })
  assert.deepEqual(buildHomeTitlePayload({ es: '   ', en: 'Help' }), { es: null, en: 'Help' })
  assert.deepEqual(Object.keys(buildHomeTitlePayload({ es: 'a', en: 'b' })).sort(), ['en', 'es'])
})

// ── Marca publica ──────────────────────────────────────────────────

test('parseBranding lee home_title y tolera un backend viejo que no lo manda', () => {
  assert.deepEqual(parseBranding(API, { project_name: 'Acme', home_title: { es: 'Ayuda', en: null } }).homeTitle, { es: 'Ayuda', en: null })
  assert.equal(parseBranding(API, { project_name: 'Acme' }).homeTitle, null, 'backend viejo')
  assert.equal(parseBranding(API, { project_name: 'Acme', home_title: null }).homeTitle, null)
  assert.equal(parseBranding(API, { home_title: 'basura' }).homeTitle, null)
  assert.equal(parseBranding(API, { home_title: { es: '', en: '' } }).homeTitle, null)
  assert.equal(parseBranding(API, null).homeTitle, null)
  assert.equal(parseBranding(API, { button_label: 'Ayuda', home_title: { en: 'Help' } }).buttonLabel, 'Ayuda')
})

test('loadBranding: cachea el titulo; si la peticion falla no hay titulo (queda el defecto)', async () => {
  const data = await loadBranding(API, '', fakeFetch({ project_name: 'Acme', home_title: { es: 'Ayuda', en: 'Help' } }))
  assert.deepEqual(data.homeTitle, { es: 'Ayuda', en: 'Help' })
  assert.deepEqual(getCachedBranding(API)?.homeTitle, { es: 'Ayuda', en: 'Help' })
  resetBrandingCache()
  const failed = await loadBranding(API, '', () => Promise.reject(new Error('red')))
  assert.equal(failed.homeTitle, null)
  assert.equal(resolveHomeTitle(failed.homeTitle, 'es', 'Soporte'), 'Soporte')
  resetBrandingCache()
  const old = await loadBranding(API, '', fakeFetch({ project_name: 'Acme' }))
  assert.equal(resolveHomeTitle(old.homeTitle, 'en', 'Support'), 'Support')
})

test('guardar el titulo actualiza la cache y avisa a los suscritos (sin recargar)', async () => {
  await loadBranding(API, '', fakeFetch({ project_name: 'Acme', button_label: 'Ayuda', home_title: { es: 'Vieja', en: null } }))
  let notified = 0
  const off = subscribeBranding(() => { notified++ })
  setCachedHomeTitle(API, '', { es: '  Nueva ', en: 'New' })
  assert.deepEqual(getCachedBranding(API)?.homeTitle, { es: 'Nueva', en: 'New' })
  assert.equal(getCachedBranding(API)?.projectName, 'Acme')
  assert.equal(getCachedBranding(API)?.buttonLabel, 'Ayuda')
  assert.equal(notified, 1)
  setCachedHomeTitle(API, '', { es: 'Nueva', en: 'New' })
  assert.equal(notified, 1, 'sin cambio no avisa')
  setCachedHomeTitle(API, '', { es: null, en: null })
  assert.equal(getCachedBranding(API)?.homeTitle, null, 'vaciar vuelve al defecto')
  assert.equal(notified, 2)
  setCachedHomeTitle(API, '', undefined)
  assert.equal(notified, 2)
  off()
  setCachedHomeTitle(API, '', { es: 'Otra', en: null })
  assert.equal(notified, 2, 'tras retirar el aviso no llega nada')
})

test('guardar sin marca cacheada para ese apiUrl no crea entradas', () => {
  setCachedHomeTitle(API, '', { es: 'Algo', en: null })
  assert.equal(getCachedBranding(API), undefined)
})

// ── Cabecera ───────────────────────────────────────────────────────

test('cabecera: en el inicio usa el titulo del idioma activo con respaldo en widget.support; dentro de una app, el de la app', () => {
  const shell = src('templates/OsShell.tsx')
  assert.ok(shell.includes("const { t, locale } = useI18n()"))
  assert.ok(shell.includes('const { projectName, homeTitle } = useProjectBrandingPublic(apiUrl)'))
  assert.ok(shell.includes("t(activeApp.labelKey as Parameters<typeof t>[0])"))
  assert.ok(shell.includes("resolveHomeTitle(homeTitle, locale, t('widget.support'))"))
  const start = shell.indexOf('const mainTitle')
  const block = shell.slice(start, shell.indexOf('return (', start))
  assert.ok(block.indexOf('activeApp') < block.indexOf('resolveHomeTitle'), 'la rama de la app va primero y no se personaliza')
  assert.equal(block.split('resolveHomeTitle').length - 1, 1)
  // El nombre del proyecto no se toca.
  assert.ok(shell.includes('buildWindowTitle(mainTitle, activeApp ? subtitle : null, projectName)'))
  assert.ok(shell.includes("{title.project && ("))
  assert.ok(shell.includes('<span className="os-title__project">{title.project}</span>'))
  assert.equal(en.widget.support, 'Support')
  assert.equal(es.widget.support, 'Soporte')
})

test('el hook de marca expone homeTitle y Ajustes actualiza la cache al guardar', () => {
  const hook = src('hooks/useProjectBrandingPublic.ts')
  assert.ok(hook.includes('homeTitle: data.homeTitle'))
  const settings = src('hooks/useProjectSettings.ts')
  assert.ok(settings.includes("'home_title' in data.settings"))
  assert.ok(settings.includes('setCachedHomeTitle(apiUrl, brandingKey'))
  const store = src('lib/brandingStore.ts')
  assert.ok(store.includes('parseHomeTitle(raw.home_title)'))
  assert.equal(/localStorage|sessionStorage|document\.cookie/.test(src('lib/homeTitle.ts')), false)
})

// ── Formulario ─────────────────────────────────────────────────────

test('formulario: va debajo del texto del boton, envia siempre los dos idiomas y marca el error del servidor', () => {
  const body = src('organisms/ProjectScreens.tsx')
  const form = body.slice(body.indexOf('function AppearanceForm'), body.indexOf('// ── Identidad'))
  assert.ok(form.indexOf('<ButtonLabelField') > 0)
  assert.ok(form.indexOf('<ButtonLabelField') < form.indexOf('<HomeTitleField'), 'el titulo va justo debajo del texto del boton')
  assert.ok(form.includes("<SettingsField label={t('settings.homeTitle')}>"))
  assert.ok(form.includes('home_title: buildHomeTitlePayload(homeTitle)'))
  // Un solo guardado: el mismo updateSettings y el mismo boton que el resto de apariencia.
  assert.equal(form.split('updateSettings(').length - 1, 1)
  assert.equal(form.split('<SaveBar').length - 1, 1)
  assert.ok(form.includes("result.code === 'HOME_TITLE_INVALID'"))
  assert.ok(form.includes('hasHomeTitleIssues(homeTitleIssues)'))
  assert.ok(form.includes('setDone(false)'))
})

test('entradas: placeholder del idioma de cada una, maxLength 30, contador, aria-invalid, mensaje y aviso con icono Info', () => {
  const field = src('molecules/HomeTitleField.tsx')
  assert.ok(field.includes("placeholder={translateIn(locale, 'widget.support')}"))
  assert.ok(field.includes('maxLength={HOME_TITLE_LIMIT}'))
  assert.ok(field.includes("aria-invalid={invalid ? 'true' : 'false'}"))
  assert.ok(field.includes("t('errors.HOME_TITLE_INVALID')"))
  assert.ok(field.includes("t('settings.appearance.labelCounter')"))
  assert.ok(field.includes("homeTitleTone(values[locale])"))
  assert.ok(field.includes("settings.appearance.homeTitle.hint"))
  assert.ok(field.includes('<Info '))
  assert.ok(field.includes("from 'lucide-react'"))
  assert.ok(field.includes('ROLE_LOCALES.map'))
  // Sin estilos inline ni textos de negocio escritos en el front (R5).
  assert.equal(field.includes('style={{'), false)
  assert.equal(/Soporte|Support/.test(field.replace("'widget.support'", '')), false)
})

test('estilos: sin hover fuera de media, sin estilos inline en el formulario', () => {
  const css = src('styles/molecules/settings.css')
  const block = css.slice(css.indexOf('.home-title__grid'))
  assert.equal(block.includes(':hover'), false)
  assert.ok(block.includes('@media (min-width: 640px)'))
})

// ── Textos ─────────────────────────────────────────────────────────

test('textos es y en simetricos, sin em dash, con los marcadores esperados', () => {
  assert.equal(en.settings.homeTitle, 'Home Title')
  assert.equal(es.settings.homeTitle, 'Título del Inicio')
  assert.deepEqual(Object.keys(en.settings.appearance.homeTitle), Object.keys(es.settings.appearance.homeTitle))
  for (const lang of [en, es]) {
    const text = lang.settings.appearance.homeTitle
    assert.ok(text.hint.length > 0 && text.cell.includes('{title}') && text.cell.includes('{language}'))
    assert.ok(text.tooLong.includes('{max}'))
    assert.ok(lang.errors.HOME_TITLE_INVALID.length > 0)
    assert.equal(JSON.stringify([lang.settings.homeTitle, text, lang.errors.HOME_TITLE_INVALID]).includes(EM_DASH), false)
    assert.equal(fillTemplate(text.tooLong, { max: '30' }).includes('{'), false)
  }
  assert.ok(es.settings.appearance.homeTitle.hint.includes('no se puede modificar'))
  assert.ok(en.settings.appearance.homeTitle.hint.includes('cannot be changed'))
  assert.equal(homeTitleIssueKey('tooLong'), 'settings.appearance.homeTitle.tooLong')
  assert.equal(homeTitleIssueKey('invalidChars'), 'settings.appearance.homeTitle.invalidChars')
})

test('ningun archivo nuevo ni tocado lleva em dash', () => {
  for (const file of [
    'lib/homeTitle.ts', 'molecules/HomeTitleField.tsx', 'lib/brandingStore.ts', 'templates/OsShell.tsx',
    'organisms/ProjectScreens.tsx', 'hooks/useProjectSettings.ts', 'hooks/useProjectBrandingPublic.ts', 'styles/molecules/settings.css',
  ]) {
    assert.equal(src(file).includes(EM_DASH), false, file)
  }
})
