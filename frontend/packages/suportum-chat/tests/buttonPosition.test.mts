// Posicion del boton de chat (f38): precedencia (eleccion personal, proyecto, prop, defecto), eleccion personal en el almacenamiento
// propio (con persist apagado y storage roto), marca publica con `position`, cache en vivo, textos es y en y cableado en la fuente.
// Los componentes TSX no se importan en Node: su cableado se verifica sobre la fuente.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, test } from 'node:test'
import {
  DEFAULT_POSITION,
  cornerClasses,
  isLeftCorner,
  isPositionReady,
  parsePosition,
  resolvePosition,
  windowCornerClasses,
} from '../src/lib/buttonPosition.ts'
import {
  clearPersonalPosition,
  getPersonalPosition,
  readPersonalPosition,
  resetPersonalPosition,
  setPersonalPosition,
  subscribePersonalPosition,
} from '../src/lib/personalPosition.ts'
import { getCachedBranding, loadBranding, parseBranding, resetBrandingCache, setCachedPosition, subscribeBranding } from '../src/lib/brandingStore.ts'
import { STORAGE_KEYS, setStorageBackend, setPersistence, type StorageBackend } from '../src/lib/safeStorage.ts'
import { POSITION_GRID } from '../src/lib/appearanceUi.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

const src = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const API = 'https://chat.example.test'
const EM_DASH = String.fromCharCode(0x2014)
const CORNERS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as const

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
  resetPersonalPosition()
  setPersistence(true)
  setStorageBackend(null)
})
afterEach(() => {
  setStorageBackend(null)
  setPersistence(true)
})

test('parsePosition: solo las 4 esquinas, recortadas y en minusculas; lo demas es "no hay"', () => {
  for (const c of CORNERS) assert.equal(parsePosition(c), c)
  assert.equal(parsePosition('  TOP-LEFT '), 'top-left')
  assert.equal(parsePosition('Bottom-Right'), 'bottom-right')
  for (const bad of ['', '   ', 'center', 'bottom_right', 'left', 'top', null, undefined, 7, {}, [], true]) {
    assert.equal(parsePosition(bad), null, String(bad))
  }
})

test('resolvePosition: eleccion personal, luego proyecto, luego prop, luego bottom-right', () => {
  assert.equal(DEFAULT_POSITION, 'bottom-right')
  assert.equal(resolvePosition('top-left', 'top-right', 'bottom-left'), 'top-left')
  assert.equal(resolvePosition(null, 'top-right', 'bottom-left'), 'top-right')
  assert.equal(resolvePosition(null, null, 'bottom-left'), 'bottom-left')
  assert.equal(resolvePosition(null, null, undefined), 'bottom-right')
  assert.equal(resolvePosition(undefined, undefined, undefined), 'bottom-right')
})

test('resolvePosition: todas las combinaciones de presente/ausente respetan la precedencia', () => {
  const values = ['top-left', 'top-right', 'bottom-left'] as const
  for (const personalOn of [false, true]) {
    for (const projectOn of [false, true]) {
      for (const propOn of [false, true]) {
        const expected = personalOn ? values[0] : projectOn ? values[1] : propOn ? values[2] : 'bottom-right'
        const got = resolvePosition(personalOn ? values[0] : null, projectOn ? values[1] : null, propOn ? values[2] : undefined)
        assert.equal(got, expected, `${personalOn}/${projectOn}/${propOn}`)
      }
    }
  }
})

test('resolvePosition: invalidos, vacios y mayusculas', () => {
  assert.equal(resolvePosition('', 'top-right', 'top-left'), 'top-right')
  assert.equal(resolvePosition('centro', '   ', 'top-left'), 'top-left')
  assert.equal(resolvePosition(42, { a: 1 }, 'nada'), 'bottom-right')
  assert.equal(resolvePosition(' TOP-RIGHT ', null, undefined), 'top-right')
  assert.equal(resolvePosition(null, 'Bottom-Left', 'top-left'), 'bottom-left')
  assert.equal(resolvePosition(null, null, 'TOP-LEFT'), 'top-left')
  assert.equal(resolvePosition(null, null, null, 'top-left'), 'top-left', 'respaldo propio')
})

test('isPositionReady: con eleccion personal se muestra de inmediato; si no, espera a la marca', () => {
  assert.equal(isPositionReady(true, false), true)
  assert.equal(isPositionReady(false, false), false)
  assert.equal(isPositionReady(false, true), true)
  assert.equal(isPositionReady(true, true), true)
})

test('cornerClasses e isLeftCorner cubren las 4 esquinas', () => {
  assert.equal(cornerClasses('bottom-right'), 'bottom-6 right-6 corner-safe corner-bottom corner-right')
  assert.equal(cornerClasses('bottom-left'), 'bottom-6 left-6 corner-safe corner-bottom corner-left')
  assert.equal(cornerClasses('top-right'), 'top-6 right-6 corner-safe corner-top corner-right')
  assert.equal(cornerClasses('top-left'), 'top-6 left-6 corner-safe corner-top corner-left')
  assert.deepEqual(CORNERS.filter(isLeftCorner), ['bottom-left', 'top-left'])
  assert.deepEqual([...POSITION_GRID].sort(), [...CORNERS].sort())
})

test('eleccion personal: lee, escribe y borra solo suportum:position', () => {
  const s = fakeStorage({ 'otra-clave': 'x' })
  setStorageBackend(s)
  assert.equal(STORAGE_KEYS.position, 'suportum:position')
  assert.equal(getPersonalPosition(), null)
  setPersonalPosition('top-left')
  assert.equal(s.data.get('suportum:position'), 'top-left')
  assert.equal(getPersonalPosition(), 'top-left')
  assert.equal(readPersonalPosition(), 'top-left')
  clearPersonalPosition()
  assert.equal(s.data.has('suportum:position'), false)
  assert.equal(getPersonalPosition(), null)
  assert.equal(s.data.get('otra-clave'), 'x')
  assert.deepEqual([...s.data.keys()], ['otra-clave'])
})

test('eleccion personal: se lee de forma sincrona de lo ya guardado y un valor invalido cuenta como "no hay"', () => {
  setStorageBackend(fakeStorage({ 'suportum:position': 'bottom-left' }))
  assert.equal(getPersonalPosition(), 'bottom-left')
  setStorageBackend(fakeStorage({ 'suportum:position': 'centro' }))
  assert.equal(getPersonalPosition(), null)
  setStorageBackend(fakeStorage({ 'suportum:position': ' TOP-RIGHT ' }))
  assert.equal(getPersonalPosition(), 'top-right')
})

test('eleccion personal: una esquina invalida no escribe ni avisa', () => {
  const s = fakeStorage()
  setStorageBackend(s)
  let notified = 0
  subscribePersonalPosition(() => { notified++ })
  setPersonalPosition('centro')
  setPersonalPosition(null)
  assert.equal(s.data.size, 0)
  assert.equal(notified, 0)
})

test('eleccion personal: persist apagado no lee ni escribe el storage, pero vale en memoria durante la sesion', () => {
  const s = fakeStorage({ 'suportum:position': 'top-right' })
  let calls = 0
  setStorageBackend({
    getItem: (k) => { calls++; return s.getItem(k) },
    setItem: (k, v) => { calls++; s.setItem(k, v) },
    removeItem: (k) => { calls++; s.removeItem(k) },
  })
  assert.equal(getPersonalPosition(false), null, 'no lee lo guardado')
  setPersonalPosition('bottom-left', false)
  assert.equal(getPersonalPosition(false), 'bottom-left', 'el boton se mueve igual')
  clearPersonalPosition(false)
  assert.equal(getPersonalPosition(false), null)
  assert.equal(calls, 0, 'cero accesos al storage de la pagina')
  assert.equal(s.data.get('suportum:position'), 'top-right', 'lo guardado no se toca')
  // La bandera global tambien lo apaga.
  setPersistence(false)
  assert.equal(readPersonalPosition(), null)
  setPersonalPosition('top-left')
  assert.equal(calls, 0)
})

test('eleccion personal: un storage que lanza no rompe nada', () => {
  setStorageBackend({
    getItem: () => { throw new Error('bloqueado') },
    setItem: () => { throw new Error('cuota') },
    removeItem: () => { throw new Error('bloqueado') },
  })
  assert.equal(getPersonalPosition(), null)
  setPersonalPosition('top-left')
  assert.equal(getPersonalPosition(), 'top-left', 'queda en memoria')
  clearPersonalPosition()
  assert.equal(getPersonalPosition(), null)
})

test('eleccion personal: cada cambio avisa y el aviso se puede retirar', () => {
  setStorageBackend(fakeStorage())
  let notified = 0
  const off = subscribePersonalPosition(() => { notified++ })
  setPersonalPosition('top-left')
  clearPersonalPosition()
  assert.equal(notified, 2)
  off()
  setPersonalPosition('top-right')
  assert.equal(notified, 2)
})

test('parseBranding lee position y tolera un backend viejo que no la manda', () => {
  assert.equal(parseBranding(API, { position: 'top-left' }).position, 'top-left')
  assert.equal(parseBranding(API, { position: ' Top-Right ' }).position, 'top-right')
  assert.equal(parseBranding(API, { position: null }).position, null)
  assert.equal(parseBranding(API, { logo_url: null, project_name: 'Acme', button_label: 'Ayuda' }).position, null)
  assert.equal(parseBranding(API, { position: 'centro' }).position, null)
  assert.equal(parseBranding(API, { position: 3 }).position, null)
  assert.equal(parseBranding(API, null).position, null)
  assert.equal(parseBranding(API, { position: 'top-left', button_label: 'Ayuda' }).buttonLabel, 'Ayuda')
})

test('loadBranding: con position la cachea; si falla la peticion no hay posicion del proyecto', async () => {
  const data = await loadBranding(API, '', fakeFetch({ logo_url: null, project_name: 'Acme', button_label: null, position: 'bottom-left' }))
  assert.equal(data.position, 'bottom-left')
  assert.equal(getCachedBranding(API)?.position, 'bottom-left')
  resetBrandingCache()
  const failed = await loadBranding(API, '', () => Promise.reject(new Error('red')))
  assert.equal(failed.position, null)
  assert.equal(resolvePosition(null, failed.position, 'top-left'), 'top-left', 'cae a prop')
  assert.equal(resolvePosition(null, failed.position, undefined), 'bottom-right', 'o al defecto')
})

test('guardar la posicion actualiza la cache y avisa (el boton se mueve sin recargar)', async () => {
  await loadBranding(API, '', fakeFetch({ project_name: 'Acme', button_label: 'Ayuda', position: 'bottom-right' }))
  let notified = 0
  const off = subscribeBranding(() => { notified++ })
  setCachedPosition(API, '', 'top-left')
  assert.equal(getCachedBranding(API)?.position, 'top-left')
  assert.equal(getCachedBranding(API)?.buttonLabel, 'Ayuda')
  assert.equal(getCachedBranding(API)?.projectName, 'Acme')
  assert.equal(notified, 1)
  setCachedPosition(API, '', ' TOP-LEFT ')
  assert.equal(notified, 1, 'sin cambio no avisa')
  setCachedPosition(API, '', undefined)
  assert.equal(getCachedBranding(API)?.position, null, 'sin valor vuelve al defecto')
  assert.equal(notified, 2)
  off()
  setCachedPosition(API, '', 'top-right')
  assert.equal(notified, 2)
})

test('guardar la posicion sin marca cacheada para ese apiUrl no crea entradas', () => {
  setCachedPosition(API, '', 'top-left')
  assert.equal(getCachedBranding(API), undefined)
})

test('textos es y en: titulo del defecto, boton de restablecer y ayudas, sin em dash', () => {
  assert.equal(es.settings.positionDefault, 'Posición por Defecto del Botón de Chat')
  assert.equal(en.settings.positionDefault, 'Default Chat Button Position')
  assert.equal(es.settings.position, 'Posición del Botón de Chat')
  assert.equal(en.settings.position, 'Chat Button Position')
  assert.equal(es.settings.positionUseDefault, 'Usar la del proyecto')
  assert.equal(en.settings.positionUseDefault, 'Use the project default')
  for (const lang of [en, es]) {
    assert.ok(lang.settings.appearance.hints.position.length > 0)
    assert.ok(lang.settings.appearance.hints.positionPersonal.includes('{corner}'))
    assert.equal(JSON.stringify(lang.settings).includes(EM_DASH), false)
    for (const c of CORNERS) assert.ok(lang.settings.positions[c].length > 0, c)
  }
})

test('cableado: el boton usa la precedencia y no salta; la barra minimizada sigue la esquina', () => {
  const widget = src('templates/FloatingWidget.tsx')
  assert.ok(widget.includes('useButtonPosition(apiUrl, propPosition)'))
  assert.ok(widget.includes('positionReady && styleReady && themeReady ? <ChatButton'))
  assert.equal(widget.includes("position = 'bottom-right'"), false, 'la prop ya no fija el defecto antes de resolver')
  assert.equal(widget.includes('bottom-6 right-6'), false)
  assert.ok(widget.includes('cornerClasses(position)'))
  assert.ok(widget.includes('DefaultPositionContext.Provider value={defaultPosition}'))
  assert.equal(widget.split('position={position} label={label}').length - 1, 2, 'boton cerrado y restaurado usan la misma esquina')

  const hook = src('hooks/useButtonPosition.ts')
  assert.ok(hook.includes('resolvePosition(personal, projectPosition, propPosition)'))
  assert.ok(hook.includes('BRANDING_WAIT_MS'))

  const button = src('templates/ChatButton.tsx')
  assert.ok(button.includes('cornerClasses(position)'))
})

test('cableado: Ajustes admin dice "por defecto"; la pantalla personal tiene el selector y el restablecer', () => {
  const admin = src('organisms/ProjectScreens.tsx')
  assert.ok(admin.includes("label={t('settings.positionDefault')}"))
  assert.ok(admin.includes("hint={t('settings.appearance.hints.position')}"))

  const personal = src('organisms/PersonalScreens.tsx')
  assert.ok(personal.includes('PositionPicker'))
  assert.ok(personal.includes('usePersonalPosition()'))
  assert.ok(personal.includes('value={personal ?? defaultPosition}'))
  assert.ok(personal.includes("label: t('settings.positionUseDefault'), disabled: personal === null, onClick: reset"))
  assert.ok(personal.includes('onChange={choose}'))
  assert.equal(personal.includes('settings.save'), false, 'se aplica al instante, sin boton Guardar')

  const settings = src('hooks/useProjectSettings.ts')
  assert.ok(settings.includes('setCachedPosition(apiUrl, brandingKey'))
})

test('aislamiento f19: la eleccion personal solo toca suportum:position via safeStorage', () => {
  const store = src('lib/personalPosition.ts')
  assert.equal(/localStorage|sessionStorage|document\.cookie|history\./.test(store), false)
  assert.ok(store.includes("from './safeStorage.ts'"))
  const hookSrc = src('hooks/usePersonalPosition.ts')
  assert.ok(hookSrc.includes('usePersistence()'))
})

test('llegada con glitch: keyframes suportum-, 4 origenes, colores de tokens y bloque reduced-motion', () => {
  const anim = src('styles/animations.css')
  const block = anim.slice(anim.indexOf('@keyframes suportum-chat-btn-arrive'), anim.indexOf('@keyframes suportum-chat-ring'))
  assert.ok(block.length > 100, 'existe la animacion de llegada')
  assert.ok(block.includes('--glitch-red') && block.includes('--glitch-cyan'))
  assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}|rgba?\(/, 'solo tokens de tema, sin colores fijos')
  assert.equal(block.includes('rem'), false)

  const css = src('styles/templates/floating-widget.css')
  assert.ok(css.includes('.chat-btn-wrap.chat-btn-wrap--arrive { animation: suportum-chat-btn-arrive 420ms'))
  for (const [v, h] of [['bottom', 'right'], ['bottom', 'left'], ['top', 'right'], ['top', 'left']]) {
    assert.ok(css.includes(`.chat-btn-wrap--arrive.corner-${v}.corner-${h} { transform-origin: ${v} ${h}; }`), `${v}-${h}`)
  }
  assert.ok(css.includes('.chat-btn-wrap--arrive.corner-left { --glitch-dir: -1; }'))
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)', css.indexOf('.chat-icon__stroke')))
  assert.ok(reduced.includes('.chat-btn-wrap.chat-btn-wrap--arrive'), 'con movimiento reducido aparece directo')
  assert.ok(reduced.includes('animation: none'))
  // La entrada de siempre no cambia.
  assert.ok(css.includes('.chat-btn-wrap { animation: suportum-chat-btn-in 380ms cubic-bezier(0.2, 0.9, 0.3, 1.15) both; }'))
})

test('llegada con glitch: solo cuando el boton aparece despues de esperar, una vez', () => {
  const hook = src('hooks/useButtonPosition.ts')
  assert.ok(hook.includes('useState(!ready)'), 'se fija en el primer render')
  const widget = src('templates/FloatingWidget.tsx')
  assert.ok(widget.includes('const arrive = (positionDeferred || styleDeferred || themeDeferred) && !arrivalPlayed.current'))
  assert.ok(widget.includes('arrive={arrive}'))
  assert.equal(widget.split('arrive={arrive}').length - 1, 1, 'el boton restaurado en movil no la repite')
  const button = src('templates/ChatButton.tsx')
  assert.ok(button.includes('useState(arrive)'), 'se lee solo al montar')
  assert.ok(button.includes("' chat-btn-wrap--arrive'"))
})

test('f40 windowCornerClasses: 4 esquinas con variantes lg, bottom-right como siempre', () => {
  assert.equal(windowCornerClasses('bottom-right'), 'lg:bottom-6 lg:right-6 window-safe corner-bottom corner-right')
  assert.equal(windowCornerClasses('bottom-left'), 'lg:bottom-6 lg:left-6 window-safe corner-bottom corner-left')
  assert.equal(windowCornerClasses('top-right'), 'lg:top-6 lg:right-6 window-safe corner-top corner-right')
  assert.equal(windowCornerClasses('top-left'), 'lg:top-6 lg:left-6 window-safe corner-top corner-left')
  for (const c of CORNERS) {
    const classes = windowCornerClasses(c).split(' ')
    // El anclaje solo en escritorio: ninguna utilidad de borde sin prefijo lg (en movil la ventana es inset-0).
    assert.equal(classes.some((k) => /^(top|bottom|left|right)-\d/.test(k)), false, c)
    // Mismas esquinas y mismo margen que el boton y la barra minimizada.
    const [v, h] = c.split('-')
    assert.ok(classes.includes(`lg:${v}-6`) && classes.includes(`lg:${h}-6`) && classes.includes(`corner-${v}`) && classes.includes(`corner-${h}`), c)
    assert.ok(cornerClasses(c).includes(`${v}-6`) && cornerClasses(c).includes(`${h}-6`), c)
  }
})

test('f40 cableado: la ventana abierta usa la esquina efectiva, no clases fijas', () => {
  const widget = src('templates/FloatingWidget.tsx')
  assert.ok(widget.includes('windowCornerClasses(position)'))
  assert.ok(widget.includes("'lg:inset-auto lg:w-[430px]'"))
  assert.equal(widget.includes('lg:bottom-6'), false)
  assert.equal(widget.includes('lg:right-6'), false)
  // Ventana, barra y boton leen la misma `position` de useButtonPosition: cambiarla con la ventana abierta cambia el anclaje al render.
  assert.equal(widget.split('useButtonPosition(').length - 1, 1)
  assert.equal(/style=\{\{/.test(widget), false)
})

test('f40 CSS: origenes por esquina en entrada, cierre, minimizar y restaurar; margen seguro y alto acotado', () => {
  const anim = src('styles/animations.css')
  for (const [v, h] of [['bottom', 'right'], ['bottom', 'left'], ['top', 'right'], ['top', 'left']]) {
    for (const cls of ['widget-enter', 'widget-exit']) {
      assert.ok(anim.includes(`.${cls}.corner-${v}.corner-${h} { transform-origin: ${v} ${h}; }`), `${cls} ${v}-${h}`)
    }
  }
  // Defecto intacto: sin modificador, las bases siguen en bottom right / bottom center.
  assert.match(anim, /\.widget-enter \{\s*transform-origin: bottom right;/)
  assert.match(anim, /\.widget-exit \{\s*transform-origin: bottom right;/)
  assert.match(anim, /\.widget-minimize-exit \{\s*transform-origin: bottom center;/)
  assert.match(anim, /\.widget-restore-enter \{\s*transform-origin: bottom center;/)
  assert.ok(anim.includes('.widget-minimize-exit.corner-bottom, .widget-restore-enter.corner-bottom { transform-origin: bottom center; }'))
  assert.ok(anim.includes('.widget-minimize-exit.corner-top, .widget-restore-enter.corner-top { transform-origin: top center; }'))
  // La barra cierra hacia el lado de la esquina.
  assert.ok(anim.includes('.bar-close-exit.bar-origin-left { transform-origin: left center; }'))

  const css = src('styles/templates/floating-widget.css')
  const win = css.slice(css.indexOf('@media (min-width: 1024px) {'), css.indexOf('/* Barra minimizada */'))
  for (const [cls, prop] of [['bottom', 'bottom'], ['top', 'top'], ['right', 'right'], ['left', 'left']]) {
    assert.ok(win.includes(`.window-safe.corner-${cls} { ${prop}: max(24px, env(safe-area-inset-${prop}, 0px)); }`), cls)
  }
  assert.equal(css.slice(0, css.indexOf('@media (min-width: 1024px) {')).includes('window-safe'), false, 'el margen seguro de la ventana solo en escritorio')

  const util = src('styles/utilities.css')
  const desktop = util.slice(util.indexOf('@media (min-width: 1024px)'), util.indexOf('/* ── Scroll interno'))
  assert.ok(desktop.includes('height: 600px;'))
  assert.ok(desktop.includes('max-height: calc(100vh - 48px);'))
  assert.ok(desktop.indexOf('calc(100vh - 48px)') < desktop.indexOf('calc(100dvh - 48px)'), 'fallback vh antes de dvh')
  assert.equal(/\d\s*rem/.test(win + desktop), false, 'sin rem en lo nuevo (el build lo convierte, pero lo nuevo va en px)')
})

test('f40 reduced-motion: las animaciones de la ventana siguen apagadas por JS', () => {
  const widget = src('templates/FloatingWidget.tsx')
  assert.ok(widget.includes("matchMedia('(prefers-reduced-motion: reduce)')"))
  assert.ok(widget.includes('if (!prefersReducedMotion) {'))
})
