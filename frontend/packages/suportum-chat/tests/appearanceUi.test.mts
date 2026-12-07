// Ajustes de apariencia (f36): navegacion con flechas, selector de esquina, contador y vista previa de la etiqueta, textos es y en,
// y el orden de la pantalla (Tema e Idioma, separador "Admin", posicion y etiqueta). Las pantallas son TSX (no se importan en Node):
// el orden y la ausencia de campos admin en la pantalla personal se verifican sobre su fuente.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  BUTTON_LABEL_MAX,
  POSITION_GRID,
  isLabelOver,
  labelLength,
  previewLabel,
  stepCorner,
  stepIndex,
} from '../src/lib/appearanceUi.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'
import { THEME_IDS, THEMES } from '../src/lib/themes.ts'
import { STYLES_DIR, readCss, stripComments } from './helpers/css.mts'
import { join } from 'node:path'

const src = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')

const pick = (obj: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj)

test('stepIndex: flechas con vuelta, Inicio y Fin; otras teclas no aplican', () => {
  assert.equal(stepIndex(2, 0, 'ArrowRight'), 1)
  assert.equal(stepIndex(2, 1, 'ArrowRight'), 0)
  assert.equal(stepIndex(2, 0, 'ArrowLeft'), 1)
  assert.equal(stepIndex(3, 1, 'ArrowDown'), 2)
  assert.equal(stepIndex(3, 1, 'ArrowUp'), 0)
  assert.equal(stepIndex(3, 1, 'Home'), 0)
  assert.equal(stepIndex(3, 1, 'End'), 2)
  for (const key of ['a', 'Enter', ' ', 'Tab', 'PageUp', '']) assert.equal(stepIndex(3, 1, key), null, key)
  assert.equal(stepIndex(0, 0, 'ArrowRight'), null)
  assert.equal(stepIndex(Number.NaN, 0, 'ArrowRight'), null)
  assert.equal(stepIndex(3, 99, 'ArrowRight'), 1)
})

test('POSITION_GRID es la cuadricula 2x2 en orden visual y cubre las cuatro esquinas', () => {
  assert.deepEqual([...POSITION_GRID], ['top-left', 'top-right', 'bottom-left', 'bottom-right'])
})

test('stepCorner: las flechas se mueven por la cuadricula y en el borde se quedan', () => {
  assert.equal(stepCorner('top-left', 'ArrowRight'), 'top-right')
  assert.equal(stepCorner('top-left', 'ArrowDown'), 'bottom-left')
  assert.equal(stepCorner('top-left', 'ArrowLeft'), 'top-left')
  assert.equal(stepCorner('top-left', 'ArrowUp'), 'top-left')
  assert.equal(stepCorner('bottom-right', 'ArrowLeft'), 'bottom-left')
  assert.equal(stepCorner('bottom-right', 'ArrowUp'), 'top-right')
  assert.equal(stepCorner('bottom-right', 'ArrowRight'), 'bottom-right')
  assert.equal(stepCorner('top-right', 'ArrowDown'), 'bottom-right')
  assert.equal(stepCorner('bottom-left', 'ArrowUp'), 'top-left')
  assert.equal(stepCorner('bottom-left', 'Home'), 'top-left')
  assert.equal(stepCorner('top-left', 'End'), 'bottom-right')
  for (const key of ['a', 'Enter', ' ', 'Tab', '']) assert.equal(stepCorner('top-left', key), null, key)
})

test('contador y vista previa de la etiqueta del boton', () => {
  assert.equal(BUTTON_LABEL_MAX, 60)
  assert.equal(labelLength(''), 0)
  assert.equal(labelLength('Soporte'), 7)
  assert.equal(isLabelOver('a'.repeat(60)), false)
  assert.equal(isLabelOver('a'.repeat(61)), true)
  assert.equal(previewLabel('  Ayuda  ', 'Support'), 'Ayuda')
  assert.equal(previewLabel('', 'Support'), 'Support')
  assert.equal(previewLabel('   ', 'Support'), 'Support')
})

test('textos de apariencia en Title Case, es y en, con las claves completas', () => {
  const expected: Record<string, [string, string]> = {
    'settings.theme': ['Chat Theme', 'Tema del Chat'],
    'settings.chatLanguage': ['Chat Language', 'Idioma del Chat'],
    'settings.position': ['Chat Button Position', 'Posición del Botón de Chat'],
    'settings.buttonLabel': ['Chat Button Label', 'Etiqueta del Botón de Chat'],
    'settings.adminDivider': ['Admin', 'Admin'],
    'settings.language': ['Language', 'Idioma'],
  }
  for (const [key, [inEn, inEs]] of Object.entries(expected)) {
    assert.equal(pick(en, key), inEn, `en ${key}`)
    assert.equal(pick(es, key), inEs, `es ${key}`)
  }
  const keys = [
    'settings.appearance.hints.theme', 'settings.appearance.hints.language', 'settings.appearance.hints.themePersonal',
    'settings.appearance.hints.languagePersonal', 'settings.appearance.hints.position', 'settings.appearance.hints.buttonLabel',
    'settings.appearance.labelCounter', 'settings.appearance.labelPreview',
  ]
  for (const key of keys) {
    assert.equal(typeof pick(en, key), 'string', `en ${key}`)
    assert.equal(typeof pick(es, key), 'string', `es ${key}`)
  }
  assert.match(String(pick(en, 'settings.appearance.hints.buttonLabel')), /\{max\}/)
  assert.match(String(pick(es, 'settings.appearance.hints.buttonLabel')), /\{max\}/)
  assert.match(String(pick(en, 'settings.appearance.labelCounter')), /\{n\}.*\{max\}/)
  assert.equal(Object.keys(en.settings.appearance).length, Object.keys(es.settings.appearance).length)
  assert.deepEqual(Object.keys(en.settings.appearance.hints), Object.keys(es.settings.appearance.hints))
})

test('los textos de apariencia no llevan em dash y el nombre de la microapp no cambia', () => {
  for (const lang of [en, es]) {
    const text = JSON.stringify([lang.settings.appearance, lang.settings.theme, lang.settings.position, lang.settings.buttonLabel, lang.settings.adminDivider])
    assert.equal(text.includes(String.fromCharCode(0x2014)), false)
  }
  assert.equal(en.settings.screens.appearance, 'Style')
  assert.equal(es.settings.screens.appearance, 'Estilo')
})

test('pantalla del admin: Tema e Idioma, luego el separador Admin, luego posicion y etiqueta', () => {
  const body = src('organisms/ProjectScreens.tsx')
  const form = body.slice(body.indexOf('function AppearanceForm'), body.indexOf('// ── Identidad'))
  const at = (needle: string) => form.indexOf(needle)
  const order = ['<ThemePicker', 'settings.chatLanguage', '<SettingsDivider', '<PositionPicker', '<ButtonLabelField']
  for (const needle of order) assert.ok(at(needle) > 0, `falta ${needle}`)
  for (let i = 1; i < order.length; i++) assert.ok(at(order[i - 1]) < at(order[i]), `${order[i - 1]} debe ir antes que ${order[i]}`)
  assert.equal(form.split('<SettingsDivider').length - 1, 1)
  assert.match(form, /<SettingsDivider label=\{t\('settings\.adminDivider'\)\}/)
})

test('pantalla personal: tarjetas de tema e idioma y esquina del boton, sin separador ni campos del admin', () => {
  const body = src('organisms/PersonalScreens.tsx')
  const screen = body.slice(body.indexOf('function PersonalAppearanceContent'), body.indexOf('/** Chat y notificaciones'))
  assert.ok(screen.includes('<ThemePicker'))
  assert.ok(screen.includes("t('settings.language')"))
  for (const admin of ['SettingsDivider', 'ButtonLabelField', 'settings.positionDefault', 'settings.buttonLabel', 'settings.chatLanguage']) {
    assert.equal(screen.includes(admin), false, `la pantalla personal no debe tener ${admin}`)
  }
  assert.equal(screen.includes('name="personal-theme"'), false, 'el tema ya no usa radios de texto')
})

test('ThemeCard lee sus colores del registro, es un radio y ThemePicker muestra todos los temas', () => {
  const card = src('molecules/ThemeCard.tsx')
  assert.ok(card.includes('THEMES[themeId].preview'))
  assert.ok(card.includes('role="radio"') && card.includes('aria-checked'))
  assert.doesNotMatch(card, /#[0-9a-fA-F]{3,8}\b/)
  const picker = src('organisms/ThemePicker.tsx')
  assert.ok(picker.includes('role="radiogroup"') && picker.includes('THEME_IDS.map'))
  for (const id of THEME_IDS) assert.equal(typeof (en.settings.themes as Record<string, string>)[id], 'string')
  assert.equal(THEMES['crew-dragon'].preview.bg, '#030B3A')
})

test('SettingsDivider y PositionPicker: semantica accesible', () => {
  const divider = src('molecules/SettingsDivider.tsx')
  assert.ok(divider.includes('role="separator"') && divider.includes('aria-label={label}'))
  const picker = src('molecules/PositionPicker.tsx')
  assert.ok(picker.includes('role="radiogroup"') && picker.includes('role="radio"') && picker.includes('aria-checked'))
  assert.ok(picker.includes('tabIndex={checked ? 0 : -1}'), 'roving tabindex')
  assert.ok(picker.includes('stepCorner'))
})

test('el CSS nuevo usa tokens, hover solo con puntero real y respeta el movimiento reducido', () => {
  const css = stripComments(readCss(join(STYLES_DIR, 'molecules', 'position-picker.css')))
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|\brgba?\(\s*[0-9]|\bhsla?\(/)
  const hoverRules = css.match(/[^{}]*:hover[^{}]*\{/g) ?? []
  assert.ok(hoverRules.length > 0)
  for (const rule of hoverRules) assert.ok(css.indexOf(rule) > css.indexOf('@media (hover: hover)'), rule)
  assert.match(css, /prefers-reduced-motion: reduce/)
  assert.match(css, /min-height: 44px/)
  const settings = stripComments(readCss(join(STYLES_DIR, 'molecules', 'settings.css')))
  assert.match(settings, /\.settings-divider\b/)
  assert.match(settings, /\.settings-chip-preview__chip\b/)
})
