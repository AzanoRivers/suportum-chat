// Estilos del boton cerrado del chat (f47): registro de ids, precedencia (personal, proyecto, beacon), marca publica con `button_style`,
// eleccion personal en el almacenamiento propio, contraste en los 10 temas, CSS de los 9 estilos (esquinas, movimiento reducido, rendimiento,
// sin colores fijos), cableado de ChatButton y del selector, textos es y en. Los componentes TSX no se importan en Node: su cableado se
// verifica sobre la fuente.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, test } from 'node:test'
import {
  BUTTON_STYLES,
  DEFAULT_BUTTON_STYLE,
  buttonStyleLabelKey,
  chatButtonModifier,
  isButtonStyle,
  isDefaultButtonStyle,
  isStyleReady,
  normalizeButtonStyle,
  parseButtonStyle,
  resolveButtonStyle,
} from '../src/lib/buttonStyles.ts'
import { cornerAxes, cornerClasses } from '../src/lib/buttonPosition.ts'
import { stepIndex } from '../src/lib/appearanceUi.ts'
import {
  clearPersonalButtonStyle,
  getPersonalButtonStyle,
  readPersonalButtonStyle,
  resetPersonalButtonStyle,
  setPersonalButtonStyle,
  subscribePersonalButtonStyle,
} from '../src/lib/personalButtonStyle.ts'
import { EMPTY_BRANDING, getCachedBranding, loadBranding, parseBranding, resetBrandingCache, setCachedButtonStyle, subscribeBranding } from '../src/lib/brandingStore.ts'
import { STORAGE_KEYS, setPersistence, setStorageBackend, type StorageBackend } from '../src/lib/safeStorage.ts'
import { THEMES, THEME_IDS } from '../src/lib/themes.ts'
import { contrastRatio } from '../src/lib/noteColor.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'
import { STYLES_DIR, listCssFiles, parseRules, readCss, relPath, stripComments } from './helpers/css.mts'
import { resolveColor } from './helpers/colorExpr.mts'
import { themeTokens } from './helpers/themeCss.mts'
import { join } from 'node:path'

const src = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const API = 'https://chat.example.test'
const EM_DASH = String.fromCharCode(0x2014)
const CORNERS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as const
const NEW_STYLES = BUTTON_STYLES.filter((id) => id !== 'beacon')

function fakeStorage(seed: Record<string, string> = {}): StorageBackend & { data: Map<string, string> } {
  const data = new Map(Object.entries(seed))
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v) },
    removeItem: (k) => { data.delete(k) },
  }
}

function fakeFetch(body: unknown) {
  return () => Promise.resolve({ json: () => Promise.resolve(body) })
}

beforeEach(() => {
  resetBrandingCache()
  resetPersonalButtonStyle()
  setPersistence(true)
  setStorageBackend(null)
})
afterEach(() => {
  setStorageBackend(null)
  setPersistence(true)
})

// ── Registro ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('registro: los 9 ids en orden, beacon primero y por defecto, etiqueta i18n por id', () => {
  assert.deepEqual([...BUTTON_STYLES], ['beacon', 'dot', 'outline', 'pill', 'neon', 'glass', 'hex', 'radar', 'bubble'])
  assert.equal(DEFAULT_BUTTON_STYLE, 'beacon')
  assert.equal(BUTTON_STYLES[0], DEFAULT_BUTTON_STYLE)
  assert.equal(new Set(BUTTON_STYLES).size, 9)
  for (const id of BUTTON_STYLES) assert.equal(buttonStyleLabelKey(id), `settings.buttonStyles.${id}`)
})

test('isButtonStyle: exacto, sin normalizar', () => {
  for (const id of BUTTON_STYLES) assert.equal(isButtonStyle(id), true, id)
  for (const bad of ['', ' beacon', 'Beacon', 'BEACON', 'round', 'default', null, undefined, 3, {}, [], true]) {
    assert.equal(isButtonStyle(bad), false, String(bad))
  }
})

test('parseButtonStyle: recorta y pasa a minusculas; lo demas es "no hay"', () => {
  for (const id of BUTTON_STYLES) assert.equal(parseButtonStyle(id), id)
  assert.equal(parseButtonStyle('  NEON '), 'neon')
  assert.equal(parseButtonStyle('Glass'), 'glass')
  for (const bad of ['', '   ', 'neon!', 'neon glass', 'cuadrado', '<script>', null, undefined, 7, {}, [], ['neon'], true, NaN]) {
    assert.equal(parseButtonStyle(bad), null, String(bad))
  }
})

test('normalizeButtonStyle: lo invalido o vacio da beacon', () => {
  assert.equal(normalizeButtonStyle('pill'), 'pill')
  assert.equal(normalizeButtonStyle(' HEX '), 'hex')
  for (const bad of ['', 'x', null, undefined, 42, {}]) assert.equal(normalizeButtonStyle(bad), 'beacon', String(bad))
})

// ── Precedencia ──────────────────────────────────────────────────────────────────────────────────────────────────

test('resolveButtonStyle: personal, luego proyecto, luego beacon', () => {
  assert.equal(resolveButtonStyle({ personal: 'neon', project: 'pill' }), 'neon')
  assert.equal(resolveButtonStyle({ personal: null, project: 'pill' }), 'pill')
  assert.equal(resolveButtonStyle({ project: 'pill' }), 'pill')
  assert.equal(resolveButtonStyle({ personal: null, project: null }), 'beacon')
  assert.equal(resolveButtonStyle({}), 'beacon')
})

test('resolveButtonStyle: todas las combinaciones de presente o ausente respetan la precedencia', () => {
  for (const personalOn of [false, true]) {
    for (const projectOn of [false, true]) {
      const expected = personalOn ? 'dot' : projectOn ? 'radar' : 'beacon'
      assert.equal(resolveButtonStyle({ personal: personalOn ? 'dot' : null, project: projectOn ? 'radar' : null }), expected, `${personalOn}/${projectOn}`)
    }
  }
})

test('resolveButtonStyle: invalidos, vacios y mayusculas cuentan como "no hay" y nunca lanza', () => {
  assert.equal(resolveButtonStyle({ personal: '', project: 'bubble' }), 'bubble')
  assert.equal(resolveButtonStyle({ personal: 'cuadrado', project: '   ' }), 'beacon')
  assert.equal(resolveButtonStyle({ personal: 42, project: { a: 1 } }), 'beacon')
  assert.equal(resolveButtonStyle({ personal: ' GLASS ', project: 'pill' }), 'glass')
  assert.equal(resolveButtonStyle({ personal: 'raro', project: 'Pill' }), 'pill')
  assert.doesNotThrow(() => resolveButtonStyle({ personal: Symbol.iterator as unknown, project: () => 1 }))
})

test('isStyleReady: con eleccion personal se muestra de inmediato; si no, espera a la marca', () => {
  assert.equal(isStyleReady(true, false), true)
  assert.equal(isStyleReady(false, false), false)
  assert.equal(isStyleReady(false, true), true)
  assert.equal(isStyleReady(true, true), true)
})

test('isDefaultButtonStyle: solo la tarjeta del estilo por defecto efectivo lleva la insignia', () => {
  assert.deepEqual(BUTTON_STYLES.filter((id) => isDefaultButtonStyle(id, null)), ['beacon'])
  assert.deepEqual(BUTTON_STYLES.filter((id) => isDefaultButtonStyle(id, undefined)), ['beacon'])
  assert.deepEqual(BUTTON_STYLES.filter((id) => isDefaultButtonStyle(id, 'neon')), ['neon'])
  assert.deepEqual(BUTTON_STYLES.filter((id) => isDefaultButtonStyle(id, ' Neon ')), ['neon'])
  assert.deepEqual(BUTTON_STYLES.filter((id) => isDefaultButtonStyle(id, 'raro')), ['beacon'])
})

test('chatButtonModifier: beacon no lleva ninguna clase; los demas cbs y cbs--id', () => {
  assert.equal(chatButtonModifier('beacon'), '')
  for (const id of NEW_STYLES) assert.equal(chatButtonModifier(id), `cbs cbs--${id}`)
})

test('cornerAxes: solo los ejes de la esquina, sin anclaje', () => {
  assert.equal(cornerAxes('bottom-right'), 'corner-bottom corner-right')
  assert.equal(cornerAxes('bottom-left'), 'corner-bottom corner-left')
  assert.equal(cornerAxes('top-right'), 'corner-top corner-right')
  assert.equal(cornerAxes('top-left'), 'corner-top corner-left')
  for (const c of CORNERS) assert.ok(cornerClasses(c).endsWith(cornerAxes(c)), c)
})

// ── Marca publica ────────────────────────────────────────────────────────────────────────────────────────────────

test('parseBranding lee button_style y tolera un backend viejo que no lo manda', () => {
  assert.equal(parseBranding(API, { button_style: 'neon' }).buttonStyle, 'neon')
  assert.equal(parseBranding(API, { button_style: ' Radar ' }).buttonStyle, 'radar')
  assert.equal(parseBranding(API, { button_style: null }).buttonStyle, null)
  assert.equal(parseBranding(API, { logo_url: null, project_name: 'Acme', button_label: 'Ayuda', position: 'top-left' }).buttonStyle, null)
  assert.equal(parseBranding(API, { button_style: 'cuadrado' }).buttonStyle, null)
  assert.equal(parseBranding(API, { button_style: 3 }).buttonStyle, null)
  assert.equal(parseBranding(API, null).buttonStyle, null)
  assert.equal(parseBranding(API, { button_style: 'pill', button_label: 'Ayuda', position: 'top-left' }).position, 'top-left')
  assert.equal(EMPTY_BRANDING.buttonStyle, null)
})

test('loadBranding: con button_style lo cachea; si falla la peticion cae a "sin estilo del proyecto" y rige beacon', async () => {
  const data = await loadBranding(API, '', fakeFetch({ project_name: 'Acme', button_style: 'glass' }))
  assert.equal(data.buttonStyle, 'glass')
  assert.equal(getCachedBranding(API)?.buttonStyle, 'glass')
  resetBrandingCache()
  const failed = await loadBranding(API, '', () => Promise.reject(new Error('red')))
  assert.equal(failed.buttonStyle, null)
  assert.equal(resolveButtonStyle({ personal: null, project: failed.buttonStyle }), 'beacon')
})

test('setCachedButtonStyle actualiza la cache y avisa; sin cambio no avisa; sin marca cacheada no crea entradas', async () => {
  setCachedButtonStyle(API, '', 'neon')
  assert.equal(getCachedBranding(API), undefined)

  await loadBranding(API, '', fakeFetch({ project_name: 'Acme', button_label: 'Ayuda', position: 'bottom-left', button_style: 'dot' }))
  let notified = 0
  const off = subscribeBranding(() => { notified++ })
  setCachedButtonStyle(API, '', 'pill')
  assert.equal(getCachedBranding(API)?.buttonStyle, 'pill')
  assert.equal(getCachedBranding(API)?.buttonLabel, 'Ayuda')
  assert.equal(getCachedBranding(API)?.position, 'bottom-left')
  assert.equal(notified, 1)
  setCachedButtonStyle(API, '', ' PILL ')
  assert.equal(notified, 1, 'sin cambio no avisa')
  setCachedButtonStyle(API, '', 'raro')
  assert.equal(getCachedBranding(API)?.buttonStyle, null, 'un valor invalido deja "sin estilo del proyecto"')
  assert.equal(notified, 2)
  setCachedButtonStyle(API, '', undefined)
  assert.equal(notified, 2, 'null a null no avisa')
  off()
  setCachedButtonStyle(API, '', 'hex')
  assert.equal(notified, 2)
})

// ── Eleccion personal ────────────────────────────────────────────────────────────────────────────────────────────

test('eleccion personal: lee, escribe y borra solo suportum:button-style', () => {
  const s = fakeStorage({ 'otra-clave': 'x' })
  setStorageBackend(s)
  assert.equal(STORAGE_KEYS.buttonStyle, 'suportum:button-style')
  assert.equal(getPersonalButtonStyle(), null)
  assert.equal(s.data.size, 1, 'leer no escribe nada')
  setPersonalButtonStyle('neon')
  assert.equal(s.data.get('suportum:button-style'), 'neon')
  assert.equal(getPersonalButtonStyle(), 'neon')
  assert.equal(readPersonalButtonStyle(), 'neon')
  clearPersonalButtonStyle()
  assert.equal(s.data.has('suportum:button-style'), false)
  assert.equal(getPersonalButtonStyle(), null)
  assert.deepEqual([...s.data.keys()], ['otra-clave'])
})

test('eleccion personal: se lee de forma sincrona de lo ya guardado y un valor invalido cuenta como "no hay"', () => {
  setStorageBackend(fakeStorage({ 'suportum:button-style': 'hex' }))
  assert.equal(getPersonalButtonStyle(), 'hex')
  setStorageBackend(fakeStorage({ 'suportum:button-style': 'cuadrado' }))
  assert.equal(getPersonalButtonStyle(), null)
  setStorageBackend(fakeStorage({ 'suportum:button-style': ' BUBBLE ' }))
  assert.equal(getPersonalButtonStyle(), 'bubble')
})

test('eleccion personal: escribe solo cuando el usuario cambia (un estilo invalido no escribe ni avisa)', () => {
  const s = fakeStorage()
  let writes = 0
  setStorageBackend({ ...s, setItem: (k, v) => { writes++; s.setItem(k, v) } })
  let notified = 0
  subscribePersonalButtonStyle(() => { notified++ })
  assert.equal(getPersonalButtonStyle(), null)
  assert.equal(writes, 0, 'cargar el widget no escribe')
  setPersonalButtonStyle('cuadrado')
  setPersonalButtonStyle(null)
  assert.equal(writes, 0)
  assert.equal(notified, 0)
  setPersonalButtonStyle('dot')
  assert.equal(writes, 1)
  assert.equal(notified, 1)
})

test('eleccion personal: persist apagado no lee ni escribe el storage, pero vale en memoria durante la sesion', () => {
  const s = fakeStorage({ 'suportum:button-style': 'radar' })
  let calls = 0
  setStorageBackend({
    getItem: (k) => { calls++; return s.getItem(k) },
    setItem: (k, v) => { calls++; s.setItem(k, v) },
    removeItem: (k) => { calls++; s.removeItem(k) },
  })
  assert.equal(getPersonalButtonStyle(false), null, 'no lee lo guardado')
  setPersonalButtonStyle('glass', false)
  assert.equal(getPersonalButtonStyle(false), 'glass', 'el boton cambia igual')
  clearPersonalButtonStyle(false)
  assert.equal(getPersonalButtonStyle(false), null)
  assert.equal(calls, 0, 'cero accesos al storage de la pagina')
  assert.equal(s.data.get('suportum:button-style'), 'radar', 'lo guardado no se toca')
  setPersistence(false)
  assert.equal(readPersonalButtonStyle(), null)
  setPersonalButtonStyle('dot')
  assert.equal(calls, 0)
})

test('eleccion personal: un storage que lanza no rompe nada', () => {
  setStorageBackend({
    getItem: () => { throw new Error('bloqueado') },
    setItem: () => { throw new Error('cuota') },
    removeItem: () => { throw new Error('bloqueado') },
  })
  assert.equal(getPersonalButtonStyle(), null)
  setPersonalButtonStyle('pill')
  assert.equal(getPersonalButtonStyle(), 'pill', 'queda en memoria')
  clearPersonalButtonStyle()
  assert.equal(getPersonalButtonStyle(), null)
})

test('eleccion personal: cada cambio avisa y el aviso se puede retirar', () => {
  setStorageBackend(fakeStorage())
  let notified = 0
  const off = subscribePersonalButtonStyle(() => { notified++ })
  setPersonalButtonStyle('neon')
  clearPersonalButtonStyle()
  assert.equal(notified, 2)
  off()
  setPersonalButtonStyle('hex')
  assert.equal(notified, 2)
})

test('aislamiento f19: la eleccion personal solo toca suportum:button-style via safeStorage', () => {
  const store = src('lib/personalButtonStyle.ts')
  assert.equal(/localStorage|sessionStorage|document\.cookie|history\./.test(store), false)
  assert.ok(store.includes("from './safeStorage.ts'"))
  assert.ok(src('hooks/usePersonalButtonStyle.ts').includes('usePersistence()'))
})

// ── Contraste por estilo y tema ──────────────────────────────────────────────────────────────────────────────────

const STYLES_CSS = join(STYLES_DIR, 'templates', 'chat-button-styles.css')
const css = stripComments(readCss(STYLES_CSS))

/** Cuerpo de la regla `.cbs--<id> { ... }` (la que declara los colores del estilo). */
function styleBlock(id: string): string {
  const m = new RegExp(String.raw`(?:^|\})\s*\.cbs--${id}\s*\{([^}]*)\}`).exec(css)
  assert.ok(m, `falta la regla .cbs--${id} { ... }`)
  return m[1]
}

function declared(block: string, name: string): string {
  const m = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(block)
  assert.ok(m, `falta ${name}`)
  return m[1].trim()
}

const ICON_MIN = 3
const TEXT_MIN = 4.5

/** `estilo:tema:comprobacion` a la razon. Las excepciones son colores base de un tema que no llegan al umbral, y se explican aqui. */
const CONTRAST_EXCEPTIONS: Record<string, string> = {}

function contrastFailures(): Map<string, string> {
  const out = new Map<string, string>()
  for (const id of NEW_STYLES) {
    const block = styleBlock(id)
    const fg = declared(block, '--chat-btn-fg')
    const bg = declared(block, '--chat-btn-bg')
    for (const theme of THEME_IDS) {
      const tokens = themeTokens(theme)
      const f = resolveColor(fg, tokens)
      const b = resolveColor(bg, tokens)
      const accent = resolveColor('var(--color-accent)', tokens)
      assert.ok(f && b && accent, `${id}:${theme}: no se pudo resolver ${fg} sobre ${bg}`)
      const check = (key: string, ratio: number, min: number) => {
        if (ratio < min) out.set(`${id}:${theme}:${key}`, `${ratio.toFixed(2)} < ${min}`)
      }
      // Icono (o texto en pill) sobre el fondo del estilo: 3 para el icono, 4.5 para el texto de pill.
      check('fg-bg', contrastRatio(f, b), id === 'pill' ? TEXT_MIN : ICON_MIN)
      // El icono de pill va en acento, no en el color del texto.
      if (id === 'pill') check('icon-bg', contrastRatio(accent, b), ICON_MIN)
      // outline se rellena de acento al pasar el puntero o al enfocar: el icono pasa a `--color-text-on-accent`.
      if (id === 'outline') {
        const onAccent = resolveColor('var(--color-text-on-accent)', tokens)
        assert.ok(onAccent, `${theme}: sin --color-text-on-accent`)
        check('filled', contrastRatio(onAccent, accent), ICON_MIN)
      }
    }
  }
  return out
}

test('contraste: el icono de cada estilo llega a 3 y el texto de pill a 4.5 sobre su fondo, en los 10 temas', () => {
  const unexpected = [...contrastFailures()].filter(([key]) => !(key in CONTRAST_EXCEPTIONS)).map(([key, why]) => `${key} (${why})`)
  assert.deepEqual(unexpected, [])
})

test('contraste: la lista de excepciones no tiene entradas viejas y cada una dice el motivo', () => {
  const failed = contrastFailures()
  for (const [key, reason] of Object.entries(CONTRAST_EXCEPTIONS)) {
    assert.ok(failed.has(key), `${key} ya cumple el umbral: quitar la excepcion`)
    assert.ok(reason.length > 10, `${key}: falta el motivo`)
  }
})

test('contraste: cada estilo declara --chat-btn-fg y --chat-btn-bg solo con tokens del tema (sin colores fijos)', () => {
  for (const id of NEW_STYLES) {
    const block = styleBlock(id)
    for (const name of ['--chat-btn-fg', '--chat-btn-bg']) {
      const value = declared(block, name)
      assert.match(value, /var\(--/, `${id} ${name}`)
      assert.doesNotMatch(value, /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(\s*[0-9]/, `${id} ${name} usa un color fijo`)
    }
  }
})

test('el resolvedor de colores de la prueba entiende var(), hex y color-mix (si no, el contraste pasaria en vacio)', () => {
  const tokens = new Map([['--a', '#000000'], ['--b', 'var(--a)'], ['--c', '#ffffff']])
  assert.equal(resolveColor('var(--b)', tokens), '#000000')
  assert.equal(resolveColor('color-mix(in srgb, var(--a) 25%, var(--c))', tokens), '#bfbfbf')
  assert.equal(resolveColor('color-mix(in srgb, var(--a), var(--c))', tokens), '#808080')
  assert.equal(resolveColor('color-mix(in srgb, var(--a) 10%, color-mix(in srgb, var(--a) 50%, var(--c)))', tokens), '#737373')
  assert.equal(resolveColor('var(--nada)', tokens), null)
  assert.equal(resolveColor('rgba(1, 2, 3, 0.5)', tokens), null)
})

// ── CSS de los estilos ───────────────────────────────────────────────────────────────────────────────────────────

test('CSS: los 8 estilos nuevos estan declarados y beacon no (sigue siendo el boton de siempre de floating-widget.css)', () => {
  for (const id of NEW_STYLES) assert.ok(css.includes(`.cbs--${id} `), id)
  assert.equal(css.includes('.cbs--beacon'), false)
  const floating = stripComments(readCss(join(STYLES_DIR, 'templates', 'floating-widget.css')))
  assert.ok(floating.includes('.chat-btn {'), 'las reglas de beacon siguen en floating-widget.css')
  assert.equal(floating.includes('.cbs'), false, 'floating-widget.css no cambia')
})

test('CSS: el contenedor de cada estilo no se posiciona (la esquina y el anclaje son los del boton real, en las 4 posiciones)', () => {
  for (const id of NEW_STYLES) {
    assert.doesNotMatch(styleBlock(id), /(^|;)\s*(position|top|bottom|left|right|inset|transform)\s*:/, `${id}: el contenedor solo declara colores y max-width`)
  }
  const button = src('templates/ChatButton.tsx')
  assert.ok(button.includes('${cornerClasses(position)}'))
})

test('CSS: la cola de bubble sigue las 4 esquinas, con prefijo webkit', () => {
  for (const [v, h] of [['bottom', 'right'], ['bottom', 'left'], ['top', 'right'], ['top', 'left']]) {
    const selector = `.cbs--bubble.corner-${v}.corner-${h} .cbs__halo-shape::after`
    const at = css.indexOf(selector)
    assert.ok(at >= 0, `${v}-${h}: falta la cola`)
    const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at))
    assert.ok(body.includes('-webkit-clip-path:') && body.includes('clip-path:'), `${v}-${h}: clip-path con prefijo`)
    assert.ok(css.includes(`.cbs--bubble.corner-${v}.corner-${h} .cbs__btn { transform-origin:`), `${v}-${h}: el balanceo gira alrededor de la cola`)
  }
})

test('CSS: toda animacion infinita de un estilo se apaga con prefers-reduced-motion', () => {
  const rules = parseRules(css)
  const reduced = rules.filter((r) => r.prelude.startsWith('@media') && r.prelude.includes('prefers-reduced-motion'))
  assert.ok(reduced.length >= 1, 'falta el bloque prefers-reduced-motion')
  const reducedText = reduced.map((r) => {
    const open = css.indexOf(r.prelude)
    return css.slice(open, css.indexOf('\n}', open))
  }).join('\n')
  for (const id of NEW_STYLES) {
    const infinite = /(?:^|\n)\s*\.cbs--([a-z]+)([^{]*)\{([^}]*infinite[^}]*)\}/g
    let animated = false
    for (const m of css.matchAll(infinite)) if (m[1] === id && !css.slice(0, m.index).endsWith('@media (prefers-reduced-motion: reduce) {\n')) animated = true
    if (animated) assert.ok(reducedText.includes(`.cbs--${id}`), `${id} tiene animacion infinita y no esta en prefers-reduced-motion`)
  }
  // Los estilos con animacion infinita son los 6 con efecto (dot, outline y pill son estaticos).
  assert.deepEqual(NEW_STYLES.filter((id) => new RegExp(String.raw`\.cbs--${id}[^{]*\{[^}]*infinite`).test(css)).sort(), ['bubble', 'glass', 'hex', 'neon', 'radar'])
  assert.match(reducedText, /animation:\s*none/)
})

test('CSS: animaciones de los estilos con prefijo suportum-, definidas, y solo transform y opacity', () => {
  const anim = stripComments(readCss(join(STYLES_DIR, 'animations.css')))
  const used = new Set<string>()
  for (const m of css.matchAll(/animation:\s*([a-z0-9-]+)\s/g)) used.add(m[1])
  assert.ok(used.size >= 5, 'los estilos usan animaciones')
  for (const name of used) {
    assert.ok(name.startsWith('suportum-'), `${name} sin prefijo suportum-`)
    assert.ok(anim.includes(`@keyframes ${name} {`), `${name} no esta definido en animations.css`)
  }
  for (const name of ['suportum-cbs-breathe', 'suportum-cbs-shine', 'suportum-cbs-spin', 'suportum-cbs-sway']) {
    const at = anim.indexOf(`@keyframes ${name} {`)
    assert.ok(at >= 0, name)
    // Cuerpo del @keyframes: hasta el cierre de nivel 0.
    let depth = 0
    let end = at
    for (let i = anim.indexOf('{', at); i < anim.length; i++) {
      if (anim[i] === '{') depth++
      else if (anim[i] === '}' && --depth === 0) { end = i; break }
    }
    const props = [...anim.slice(anim.indexOf('{', at) + 1, end).matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1])
    assert.ok(props.length > 0, name)
    for (const p of props) assert.ok(p === 'transform' || p === 'opacity', `${name} anima ${p}`)
  }
})

test('CSS: aislamiento f19 y iOS (sin rem, sin @property, sin colores fijos, prefijos webkit, tamano de toque, hover con puntero real)', () => {
  const files = [STYLES_CSS, join(STYLES_DIR, 'molecules', 'button-style-card.css')]
  for (const file of files) {
    const text = stripComments(readCss(file))
    assert.doesNotMatch(text, /(?<![\w.#$-])[+-]?(?:\d+\.?\d*|\.\d+)rem(?![\w-])/i, `${relPath(file)}: rem`)
    assert.equal(text.includes('@property'), false, relPath(file))
    assert.doesNotMatch(text, /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(\s*[0-9]/, `${relPath(file)}: color fijo`)
    assert.doesNotMatch(text, /overflow-x:\s*clip/)
    assert.doesNotMatch(text, /font-family/, `${relPath(file)}: sin nombres de fuente`)
    assert.equal(/(^|[^-])backdrop-filter:/.test(text) && !text.includes('-webkit-backdrop-filter:'), false, `${relPath(file)}: backdrop-filter sin prefijo`)
    for (const rule of parseRules(text)) {
      if (rule.prelude.startsWith('@') || !rule.prelude.includes(':hover')) continue
      assert.ok(rule.ancestors.some((a) => /^@media\b[^{]*\(hover:\s*hover\)/.test(a)), `${relPath(file)}: ${rule.prelude} fuera de (hover: hover)`)
    }
  }
  const backdropCount = (css.match(/(?<!-webkit-)backdrop-filter:/g) ?? []).length
  assert.equal((css.match(/-webkit-backdrop-filter:/g) ?? []).length, backdropCount, 'cada backdrop-filter con su -webkit-')
  const clipCount = (css.match(/(?<!-webkit-)clip-path:/g) ?? []).length
  assert.equal((css.match(/-webkit-clip-path:/g) ?? []).length, clipCount, 'cada clip-path con su -webkit-')
  assert.ok(clipCount >= 6 && backdropCount >= 2)
  // Area de toque de 44 px como minimo en el boton y, donde se declara el tamano, tambien.
  assert.match(css, /\.cbs__btn \{[^}]*min-width: 44px;[^}]*min-height: 44px;/)
  for (const m of css.matchAll(/\.cbs--[a-z]+ \.cbs__btn \{[^}]*?\b(width|height):\s*(\d+)px/g)) {
    assert.ok(Number(m[2]) >= 44, `${m[0].slice(0, 40)}: ${m[1]} ${m[2]}px < 44`)
  }
  // El area clicable es el boton: las capas de efecto no reciben el puntero.
  assert.match(css, /\.cbs__fx \{[^}]*pointer-events: none;/)
  assert.match(css, /\.cbs--bubble \.cbs__halo-shape::after \{[^}]*pointer-events: none;/)
  assert.match(css, /\.cbs--radar \.cbs__btn::before,\s*\.cbs--radar \.cbs__btn::after \{[^}]*pointer-events: none;/)
  // pill: solo el con texto, ellipsis y ancho maximo de la pantalla menos los margenes.
  assert.match(css, /\.cbs--pill \{[^}]*max-width: calc\(100vw - 48px\);/)
  assert.match(css, /\.cbs__label \{[^}]*text-overflow: ellipsis;/)
  // Foco visible.
  assert.match(css, /\.cbs__btn:focus-visible \{ outline: 2px solid/)
  // outline se rellena al enfocar y con el puntero.
  assert.match(css, /\.cbs--outline \.cbs__btn:focus-visible \{[^}]*background: var\(--color-accent\)/)
  assert.match(css, /@media \(hover: hover\) \{\s*\.cbs--outline \.cbs__btn:hover \{[^}]*background: var\(--color-accent\)/)
})

test('CSS: los efectos se ajustan al tema con tokens: brillo en oscuro, sombra suave con --rgb-ink en claro', () => {
  for (const id of ['neon', 'glass', 'hex', 'radar', 'bubble', 'pill']) {
    const at = css.indexOf(`.cbs--${id}`)
    const next = css.indexOf('/* ──', at)
    const section = css.slice(at, next < 0 ? undefined : next)
    assert.ok(section.includes('var(--fx-glow)'), `${id}: brillo`)
    assert.ok(section.includes('var(--fx-shade)') || id === 'glass', `${id}: sombra suave`)
    assert.ok(/--rgb-accent|--color-accent/.test(section), `${id}: color de acento`)
  }
  assert.ok(css.includes('var(--fx-shade)') && css.includes('--rgb-ink'))
  assert.ok(css.includes('var(--spark-b)'), 'el segundo color vivo del tema alimenta los degradados')
  for (const id of THEME_IDS) {
    const tokens = themeTokens(id)
    const dark = THEMES[id].colorScheme === 'dark'
    assert.equal(tokens.get('--fx-glow'), dark ? '1' : '0', `${id}: --fx-glow`)
    assert.equal(tokens.get('--fx-shade'), dark ? '0' : '1', `${id}: --fx-shade`)
  }
})

test('CSS: sin em dash en ningun archivo nuevo o tocado por f47', () => {
  const files = [
    'styles/templates/chat-button-styles.css',
    'styles/molecules/button-style-card.css',
    'styles/animations.css',
    'styles/tokens.css',
    'lib/buttonStyles.ts',
    'lib/personalButtonStyle.ts',
    'hooks/useButtonStyle.ts',
    'hooks/usePersonalButtonStyle.ts',
    'atoms/ChatIcon.tsx',
    'atoms/ChatButtonFace.tsx',
    'atoms/ChatButtonContext.ts',
    'molecules/ButtonStyleCard.tsx',
    'organisms/ButtonStylePicker.tsx',
    'templates/ChatButton.tsx',
    'templates/FloatingWidget.tsx',
  ]
  for (const f of files) assert.equal(src(f).includes(EM_DASH), false, f)
  for (const id of THEME_IDS) assert.equal(readCss(join(STYLES_DIR, 'themes', `${id}.css`)).includes(EM_DASH), false, id)
})

test('CSS: las vistas previas del selector pausan las animaciones salvo en la tarjeta activa y con el puntero encima', () => {
  const card = stripComments(readCss(join(STYLES_DIR, 'molecules', 'button-style-card.css')))
  assert.match(card, /\.cbs-card \{[^}]*--cbs-play: paused;/)
  assert.match(card, /\.cbs-card--active \{[^}]*--cbs-play: running;/)
  assert.match(card, /@media \(hover: hover\) \{\s*\.cbs-card:hover \{ --cbs-play: running; \}/)
  assert.match(card, /\.cbs-card \.beacon,\s*\.cbs-card \.chat-btn-ring \{ animation-play-state: var\(--cbs-play\); \}/)
  // El valor por defecto (el boton real) es `running`, declarado en tokens para que el host no lo pueda definir.
  assert.match(stripComments(readCss(join(STYLES_DIR, 'tokens.css'))), /--cbs-play: running;/)
  // Cada animacion infinita de los estilos lee la pausa.
  const infiniteRules = [...css.matchAll(/\{([^}]*infinite[^}]*)\}/g)].map((m) => m[1])
  assert.equal(infiniteRules.length, 6, "neon, glass (dos bandas), hex, radar (barrido y anillos) y bubble")
  for (const body of infiniteRules) assert.ok(body.includes('animation-play-state: var(--cbs-play);'), body.slice(0, 60))
  // Rejilla de 2 columnas en movil y 3 en escritorio.
  assert.match(card, /\.button-style-grid \{[^}]*repeat\(2, minmax\(0, 1fr\)\)/)
  assert.match(card, /@media \(min-width: 1024px\) \{\s*\.button-style-grid \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \}/)
  // La escala de la vista previa entra en el escenario.
  assert.match(css, /\.cbs--preview \{[^}]*transform: scale\(0\.8\)/)
})

test('guardian de colores: ningun archivo nuevo de f47 esta en la lista blanca (los colores vienen de tokens)', () => {
  const guardian = readFileSync(new URL('./colorLiterals.test.mts', import.meta.url), 'utf8')
  assert.equal(guardian.includes('chat-button-styles.css'), false)
  assert.equal(guardian.includes('button-style-card.css'), false)
  const listed = listCssFiles(STYLES_DIR).map(relPath)
  assert.ok(listed.includes('src/styles/templates/chat-button-styles.css'))
})

// ── Cableado ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('cableado ChatButton: beacon conserva su HTML y sus clases; los demas suman el modificador en el contenedor', () => {
  const button = src('templates/ChatButton.tsx')
  // Beacon: el contenedor, la baliza, el anillo y el boton de siempre, con las mismas clases.
  assert.ok(button.includes("className={`chat-btn-wrap fixed z-(--suportum-z-root) ${cornerClasses(position)}${arriving ? ' chat-btn-wrap--arrive' : ''}`}"))
  assert.ok(button.includes('<span aria-hidden="true" className="beacon" />'))
  assert.ok(button.includes('<span aria-hidden="true" className="chat-btn-ring" />'))
  assert.ok(button.includes("'chat-btn',") && button.includes("isWinking ? 'chat-btn--winking' : 'chat-btn--normal',"))
  assert.ok(button.includes("'w-14 h-14 rounded-full',") && button.includes("'min-h-11 min-w-11',"))
  assert.ok(button.includes('<ChatIcon winking={isWinking} />'))
  // Los estilos nuevos: solo cuando no es beacon, con el modificador y la cara compartida.
  assert.ok(button.includes("const isBeacon = buttonStyle === 'beacon'"))
  assert.ok(button.includes('if (!isBeacon) {'))
  assert.ok(button.includes('${chatButtonModifier(buttonStyle)}'))
  assert.ok(button.includes('<ChatButtonFace variant={buttonStyle} label={label} />'))
  assert.ok(button.includes('aria-label={label}'))
  assert.ok(button.includes('buttonStyle = DEFAULT_BUTTON_STYLE'), 'sin prop rige beacon')
  assert.equal(/style=\{\{/.test(button), false, 'cero estilos en linea')
  // El guiño de beacon sigue igual (solo corre con beacon).
  assert.ok(button.includes('if (!isMobile || !isBeacon) return'))
})

test('cableado ChatIcon: el icono de beacon es el de siempre, movido a un atomo', () => {
  const icon = src('atoms/ChatIcon.tsx')
  assert.ok(icon.includes('M2 5.5A3.5 3.5 0 0 1 5.5 2h13A3.5 3.5 0 0 1 22 5.5v10A3.5 3.5 0 0 1 18.5 19H13l-4 3.5A1 1 0 0 1 7.4 22V19H5.5A3.5 3.5 0 0 1 2 15.5v-10z'))
  for (const cls of ['chat-icon__bubble', 'chat-icon__mark', 'chat-icon__stroke', 'chat-icon-group--visible', 'chat-icon-group--hidden']) assert.ok(icon.includes(cls), cls)
  assert.equal(/^import .* from '\.\.\/(molecules|organisms|templates)/m.test(icon), false, 'un atomo no importa de niveles superiores')
  assert.equal(/^import .* from '\.\.\/(molecules|organisms|templates)/m.test(src('atoms/ChatButtonFace.tsx')), false)
  assert.equal(/^import .* from '\.\.\/(molecules|organisms|templates)/m.test(src('atoms/ChatButtonContext.ts')), false)
  assert.equal(/^import .* from '\.\.\/(organisms|templates)/m.test(src('molecules/ButtonStyleCard.tsx')), false, 'una molecula no importa de organismos ni plantillas')
})

test('cableado FloatingWidget: el boton espera al estilo, no salta, el restaurado usa el mismo y la prop publica no cambia', () => {
  const widget = src('templates/FloatingWidget.tsx')
  assert.ok(widget.includes('useButtonStyle(apiUrl)'))
  assert.equal(widget.split('useButtonStyle(').length - 1, 1)
  assert.ok(widget.includes('positionReady && styleReady && themeReady ? <ChatButton'))
  assert.ok(widget.includes('const arrive = (positionDeferred || styleDeferred || themeDeferred) && !arrivalPlayed.current'))
  assert.equal(widget.split('buttonStyle={buttonStyle}').length - 1, 2, 'boton cerrado y restaurado usan el mismo estilo')
  assert.ok(widget.includes('ChatButtonContext.Provider value={chatButtonInfo}'))
  assert.ok(widget.includes('useMemo<ChatButtonInfo>(() => ({ defaultStyle, label, position }), [defaultStyle, label, position])'))
  const props = widget.slice(widget.indexOf('interface SuportumChatProps'), widget.indexOf('interface InnerProps'))
  assert.equal(/buttonStyle/i.test(props), false, 'la prop publica del widget no cambia')
  assert.equal(/style=\{\{/.test(widget), false)
})

test('cableado useButtonStyle: precedencia, misma espera maxima que la esquina y llegada solo si aparece diferido', () => {
  const hook = src('hooks/useButtonStyle.ts')
  assert.ok(hook.includes('resolveButtonStyle({ personal, project: projectStyle })'))
  assert.ok(hook.includes('resolveButtonStyle({ personal: null, project: projectStyle })'))
  assert.ok(hook.includes('BRANDING_WAIT_MS') && hook.includes('isBrandingReady(isLoading, waited)'))
  assert.ok(hook.includes('isStyleReady(personal !== null,'))
  assert.ok(hook.includes('useState(!ready)'))
  assert.ok(src('hooks/useProjectBrandingPublic.ts').includes('buttonStyle: data.buttonStyle'))
  assert.ok(src('hooks/useProjectSettings.ts').includes("setCachedButtonStyle(apiUrl, brandingKey, parsed ? parsed.settings?.button_style : data.settings.button_style)"))
  assert.ok(src('hooks/useProjectSettings.ts').includes('setCachedButtonStyle(apiUrl, brandingKey, parsed.settings?.button_style)'))
})

test('selector: flechas, Inicio y Fin recorren los 9 estilos con vuelta', () => {
  const n = BUTTON_STYLES.length
  assert.equal(stepIndex(n, 0, 'ArrowRight'), 1)
  assert.equal(stepIndex(n, n - 1, 'ArrowRight'), 0)
  assert.equal(stepIndex(n, 0, 'ArrowLeft'), n - 1)
  assert.equal(stepIndex(n, 3, 'ArrowDown'), 4)
  assert.equal(stepIndex(n, 3, 'ArrowUp'), 2)
  assert.equal(stepIndex(n, 5, 'Home'), 0)
  assert.equal(stepIndex(n, 5, 'End'), n - 1)
  assert.equal(stepIndex(n, 5, 'a'), null)
})

test('cableado del selector: radiogrupo, tarjetas como radio, insignia solo en la del por defecto, vista previa de cada estilo', () => {
  const picker = src('organisms/ButtonStylePicker.tsx')
  assert.ok(picker.includes('role="radiogroup"'))
  assert.ok(picker.includes('stepIndex(BUTTON_STYLES.length, index, e.key)'))
  assert.ok(picker.includes('BUTTON_STYLES.map('))
  assert.ok(picker.includes('tabIndex={value === id ? 0 : -1}'))
  assert.ok(picker.includes('disabled={reset.disabled}'))
  assert.equal(/style=\{\{/.test(picker), false)

  const card = src('molecules/ButtonStyleCard.tsx')
  assert.ok(card.includes('role="radio"') && card.includes('aria-checked={isActive}'))
  assert.ok(card.includes("e.key === 'Enter' || e.key === ' '"))
  assert.ok(card.includes('BadgeCheck') && card.includes('Check'))
  assert.ok(card.includes('const isDefault = isDefaultButtonStyle(styleId, defaultStyle)'))
  assert.ok(card.includes('{isDefault && ('))
  assert.ok(card.includes("t('settings.buttonStyles.default')"))
  assert.ok(card.includes('<span className="sr-only">'), 'texto accesible de la insignia')
  assert.ok(card.includes('{isActive && <Check'))
  assert.ok(card.includes('aria-hidden="true"'), 'la vista previa es decorativa')
  assert.ok(card.includes("styleId === 'beacon'"), 'beacon repite su HTML de siempre')
  assert.ok(card.includes('<ChatButtonFace variant={styleId} label={label} />'))
  assert.equal(/style=\{\{/.test(card), false, 'cero estilos en linea')
})

test('cableado de las pantallas: personal (al instante, restablecer) y admin (por defecto, se guarda con el formulario)', () => {
  const personal = src('organisms/PersonalScreens.tsx')
  assert.ok(personal.includes('ButtonStylePicker') && personal.includes('usePersonalButtonStyle()'))
  assert.ok(personal.includes("label={t('settings.buttonStyle')}"))
  assert.ok(personal.includes('value={personalStyle.personal ?? defaultStyle}'))
  assert.ok(personal.includes('onChange={personalStyle.choose}'))
  assert.ok(personal.includes("reset={{ label: t('settings.buttonStyleUseDefault'), disabled: personalStyle.personal === null, onClick: personalStyle.reset }}"))
  assert.ok(personal.includes("t('settings.appearance.hints.buttonStylePersonal')"))
  assert.ok(personal.indexOf("label={t('settings.position')}") < personal.indexOf("label={t('settings.buttonStyle')}"), 'debajo de la posicion')
  assert.equal(personal.includes('settings.save'), false, 'se aplica al instante, sin boton Guardar')

  const admin = src('organisms/ProjectScreens.tsx')
  assert.ok(admin.includes("label={t('settings.buttonStyleDefault')}"))
  assert.ok(admin.includes("hint={t('settings.appearance.hints.buttonStyle')}"))
  assert.ok(admin.includes('normalizeButtonStyle(project?.settings?.button_style)'))
  assert.ok(admin.includes('button_style: buttonStyle'), 'viaja el id elegido, beacon incluido')
  assert.ok(admin.includes('onChange={(next) => { setButtonStyle(next); setDone(false) }}'))
  assert.ok(admin.indexOf("label={t('settings.positionDefault')}") < admin.indexOf("label={t('settings.buttonStyleDefault')}"), 'junto a la posicion por defecto')
  assert.ok(admin.indexOf("label={t('settings.buttonStyleDefault')}") < admin.indexOf("label={t('settings.buttonLabel')}"))
  assert.ok(src('lib/projectResponse.ts').includes('button_style?: ButtonStyle'))
  assert.ok(src('lib/safeStorage.ts').includes("buttonStyle: 'suportum:button-style'"))
})

// ── Textos ───────────────────────────────────────────────────────────────────────────────────────────────────────

test('textos es y en: nombres de los 9 estilos, campos, ayudas, insignia y error, simetricos y sin em dash', () => {
  assert.deepEqual(Object.keys(en.settings.buttonStyles).sort(), [...BUTTON_STYLES, 'default'].sort())
  assert.deepEqual(Object.keys(es.settings.buttonStyles).sort(), Object.keys(en.settings.buttonStyles).sort())
  assert.deepEqual(
    BUTTON_STYLES.map((id) => es.settings.buttonStyles[id]),
    ['Faro', 'Punto', 'Contorno', 'Píldora', 'Neón', 'Cristal', 'Hexágono', 'Radar', 'Burbuja'],
  )
  assert.deepEqual(
    BUTTON_STYLES.map((id) => en.settings.buttonStyles[id]),
    ['Beacon', 'Dot', 'Outline', 'Pill', 'Neon', 'Glass', 'Hexagon', 'Radar', 'Bubble'],
  )
  assert.equal(es.settings.buttonStyles.default, 'Estilo por defecto del chat')
  assert.equal(en.settings.buttonStyles.default, 'Chat default style')
  assert.equal(es.settings.buttonStyle, 'Estilo del Botón de Chat')
  assert.equal(en.settings.buttonStyle, 'Chat Button Style')
  assert.equal(es.settings.buttonStyleDefault, 'Estilo por Defecto del Botón de Chat')
  assert.equal(en.settings.buttonStyleDefault, 'Default Chat Button Style')
  assert.equal(es.settings.buttonStyleUseDefault, 'Usar el del proyecto')
  assert.equal(en.settings.buttonStyleUseDefault, 'Use the project default')
  for (const lang of [en, es]) {
    assert.ok(lang.settings.appearance.hints.buttonStyle.length > 0)
    assert.ok(lang.settings.appearance.hints.buttonStylePersonal.includes('{style}'))
    assert.ok(lang.errors.BUTTON_STYLE_INVALID.length > 0)
    assert.equal(JSON.stringify(lang.settings).includes(EM_DASH), false)
    assert.equal(lang.errors.BUTTON_STYLE_INVALID.includes(EM_DASH), false)
  }
  assert.notEqual(es.errors.BUTTON_STYLE_INVALID, en.errors.BUTTON_STYLE_INVALID)
})
