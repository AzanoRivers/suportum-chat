// f48: correcciones de la revision amplia. Marca por clave publica del proyecto, un fallo de la marca no se cachea como si fuera la
// marca, la lectura vieja de `/auth/me` no pisa un tema recien guardado, las flechas del selector de tema guardan con espera, y la sombra
// de hex y bubble vive en una capa estatica (con `isolation` en glass y radar). Los componentes TSX no se importan en Node: su cableado
// se verifica sobre la fuente.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { beforeEach, test } from 'node:test'
import {
  FAILURE_TTL_MS,
  brandingUrl,
  getCachedBranding,
  loadBranding,
  resetBrandingCache,
  setCachedButtonStyle,
  setCachedLogoUrl,
  setCachedTheme,
  subscribeBranding,
} from '../src/lib/brandingStore.ts'
import { createDebouncedSaver, type SaverTimers } from '../src/lib/debouncedSaver.ts'
import {
  PREFERENCE_SAVE_DEBOUNCE_MS,
  canApplyAccountTheme,
  isPersonalThemeWriting,
  noteAccountTheme,
  personalThemeVersion,
  resetPersonalThemeSync,
  savePersonalTheme,
} from '../src/lib/personalTheme.ts'
import { isBrandingReady } from '../src/lib/buttonLabel.ts'

const API = 'https://chat.example.test'
const KEY_A = 'sproj_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const KEY_B = 'sproj_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
const EM_DASH = String.fromCharCode(0x2014)
const src = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')

type Reply = { ok?: boolean; body: unknown }
function fakeFetch(reply: (url: string) => Reply | Error, calls: string[] = []) {
  return async (url: string) => {
    calls.push(url)
    const r = reply(url)
    if (r instanceof Error) throw r
    return { ok: r.ok, json: async () => r.body }
  }
}

beforeEach(() => {
  resetBrandingCache()
  resetPersonalThemeSync()
})

// ── 1. Marca por proyecto ─────────────────────────────────────────────────────────────────────────────────────────

test('brandingUrl: con clave viaja como api_key codificada; sin clave no lleva query', () => {
  assert.equal(brandingUrl(API, ''), `${API}/api/v1/setup/branding`)
  assert.equal(brandingUrl(API, KEY_A), `${API}/api/v1/setup/branding?api_key=${KEY_A}`)
  assert.equal(brandingUrl(API, 'a b&c'), `${API}/api/v1/setup/branding?api_key=a%20b%26c`)
})

test('dos proyectos en un mismo apiUrl no comparten marca, ni peticion en vuelo, ni los avisos de cambio', async () => {
  const calls: string[] = []
  const f = fakeFetch((url) => ({ ok: true, body: { project_name: url.includes(KEY_A) ? 'Proyecto A' : 'Proyecto B', button_style: url.includes(KEY_A) ? 'glass' : 'hex' } }), calls)
  const [a, b] = await Promise.all([loadBranding(API, KEY_A, f), loadBranding(API, KEY_B, f)])
  assert.equal(calls.length, 2, 'una peticion por clave')
  assert.equal(a.projectName, 'Proyecto A')
  assert.equal(b.projectName, 'Proyecto B')
  assert.equal(getCachedBranding(API, KEY_A)?.buttonStyle, 'glass')
  assert.equal(getCachedBranding(API, KEY_B)?.buttonStyle, 'hex')
  assert.equal(getCachedBranding(API), undefined, 'sin clave es otra entrada')
  // La misma clave en paralelo comparte una sola peticion y luego la cache.
  const again = await Promise.all([loadBranding(API, KEY_A, f), loadBranding(API, KEY_A, f)])
  assert.equal(again[0], a)
  assert.equal(calls.length, 2)
})

test('setCachedX solo cambia la entrada de su clave', async () => {
  const f = fakeFetch(() => ({ ok: true, body: { project_name: 'Acme', theme: 'dusk', button_style: 'dot', logo_url: null } }))
  await loadBranding(API, KEY_A, f)
  await loadBranding(API, KEY_B, f)
  let notified = 0
  const off = subscribeBranding(() => { notified += 1 })
  setCachedTheme(API, KEY_A, 'matrix')
  setCachedButtonStyle(API, KEY_A, 'neon')
  setCachedLogoUrl(API, KEY_A, '/uploads/p1/branding/logo.webp')
  assert.equal(notified, 3)
  assert.equal(getCachedBranding(API, KEY_A)?.theme, 'matrix')
  assert.equal(getCachedBranding(API, KEY_A)?.buttonStyle, 'neon')
  assert.equal(getCachedBranding(API, KEY_A)?.logoUrl, `${API}/uploads/p1/branding/logo.webp`)
  assert.equal(getCachedBranding(API, KEY_B)?.theme, 'dusk')
  assert.equal(getCachedBranding(API, KEY_B)?.buttonStyle, 'dot')
  assert.equal(getCachedBranding(API, KEY_B)?.logoUrl, null)
  // Una clave sin marca cacheada no crea nada.
  setCachedTheme(API, 'otra', 'matrix')
  assert.equal(getCachedBranding(API, 'otra'), undefined)
  assert.equal(notified, 3)
  off()
})

test('sin clave (instalacion vieja) se comporta como antes: misma URL de siempre y cache por apiUrl', async () => {
  const calls: string[] = []
  const f = fakeFetch(() => ({ ok: true, body: { project_name: 'Acme' } }), calls)
  await loadBranding(API, '', f)
  await loadBranding(API, '', f)
  assert.deepEqual(calls, [`${API}/api/v1/setup/branding`])
  assert.equal(getCachedBranding(API)?.projectName, 'Acme')
  assert.equal(getCachedBranding(API, '')?.projectName, 'Acme')
})

test('el hook de marca y el de ajustes usan la clave del widget (contexto) y el widget la provee', () => {
  const hook = src('hooks/useProjectBrandingPublic.ts')
  assert.ok(hook.includes('useBrandingKey()') && hook.includes('loadBranding(apiUrl, apiKey)') && hook.includes('getCachedBranding(apiUrl, apiKey)'))
  assert.ok(hook.includes('[apiUrl, apiKey]'))
  const settings = src('hooks/useProjectSettings.ts')
  assert.ok(settings.includes('useBrandingKey()'))
  assert.equal(/setCached\w+\(apiUrl, (?!brandingKey)/.test(settings), false, 'todo setCachedX lleva la clave')
  const widget = src('templates/FloatingWidget.tsx')
  assert.ok(widget.includes('<BrandingKeyContext.Provider value={rest.apiKey'))
  assert.ok(widget.indexOf('<BrandingKeyContext.Provider') < widget.indexOf('<ThemeProvider'), 'el tema tambien lee la marca con la clave')
  assert.ok(src('providers/BrandingKeyContext.ts').includes("createContext<string>('')"))
})

// ── 2. La cache de marca no guarda fallos ──────────────────────────────────────────────────────────────────────

test('un error de red no se cachea: la marca vacia no cuenta como marca y el siguiente uso, pasado el TTL, reintenta', async () => {
  let clock = 1000
  const now = () => clock
  const calls: string[] = []
  let healthy = false
  const f = fakeFetch(() => (healthy ? { ok: true, body: { project_name: 'Acme', button_label: 'Ayuda' } } : new Error('red')), calls)
  let notified = 0
  const off = subscribeBranding(() => { notified += 1 })

  const first = await loadBranding(API, KEY_A, f, now)
  assert.equal(first.projectName, null, 'devuelve marca vacia, no lanza')
  assert.equal(getCachedBranding(API, KEY_A), undefined, 'el fallo no queda como marca cacheada')
  assert.equal(notified, 0, 'no se avisa de una marca que no existe')
  // El boton no se bloquea: la peticion ya termino (isLoading false) y el tope de espera se conserva.
  assert.equal(isBrandingReady(false, false), true)

  // Dentro del TTL no se martilla al servidor.
  clock += FAILURE_TTL_MS - 1
  const second = await loadBranding(API, KEY_A, f, now)
  assert.equal(second.projectName, null)
  assert.equal(calls.length, 1)

  // Pasado el TTL y con el servidor sano, el siguiente uso trae la marca real, la cachea y avisa.
  healthy = true
  clock += 2
  const third = await loadBranding(API, KEY_A, f, now)
  assert.equal(calls.length, 2)
  assert.equal(third.projectName, 'Acme')
  assert.equal(getCachedBranding(API, KEY_A)?.buttonLabel, 'Ayuda')
  assert.equal(notified, 1)
  // Un 200 valido se cachea como siempre: no vuelve a pedir.
  await loadBranding(API, KEY_A, f, now)
  assert.equal(calls.length, 2)
  off()
})

test('una respuesta no ok (429, 5xx) no se cachea aunque traiga un cuerpo JSON valido', async () => {
  let clock = 0
  const now = () => clock
  const calls: string[] = []
  let status: Reply = { ok: false, body: { project_name: 'No debe verse' } }
  const f = fakeFetch(() => status, calls)
  const failed = await loadBranding(API, '', f, now)
  assert.equal(failed.projectName, null)
  assert.equal(getCachedBranding(API), undefined)
  clock += FAILURE_TTL_MS + 1
  status = { ok: true, body: { project_name: 'Acme' } }
  assert.equal((await loadBranding(API, '', f, now)).projectName, 'Acme')
  assert.equal(calls.length, 2)
})

test('un cuerpo que no es un objeto JSON (HTML, lista, json roto) es un fallo, no una marca', async () => {
  let clock = 0
  const now = () => clock
  for (const body of ['<html>', null, [1, 2]]) {
    resetBrandingCache()
    const result = await loadBranding(API, '', fakeFetch(() => ({ ok: true, body })), now)
    assert.equal(result.projectName, null)
    assert.equal(getCachedBranding(API), undefined, String(body))
  }
  resetBrandingCache()
  const broken = await loadBranding(API, '', async () => ({ ok: true, json: () => Promise.reject(new Error('json')) }), now)
  assert.equal(broken.projectName, null)
  assert.equal(getCachedBranding(API), undefined)
})

test('un fallo de una clave no afecta a la marca cacheada de otra', async () => {
  const f = fakeFetch((url) => (url.includes(KEY_B) ? new Error('red') : { ok: true, body: { project_name: 'A' } }))
  await loadBranding(API, KEY_A, f)
  await loadBranding(API, KEY_B, f)
  assert.equal(getCachedBranding(API, KEY_A)?.projectName, 'A')
  assert.equal(getCachedBranding(API, KEY_B), undefined)
})

// ── 3. Lectura obsoleta del tema personal ──────────────────────────────────────────────────────────────────────

test('una lectura de /auth/me que empezo antes de un guardado local no se aplica; una que empezo despues si', async () => {
  const startedAt = personalThemeVersion()
  assert.equal(canApplyAccountTheme(startedAt), true)
  await savePersonalTheme('matrix', null, () => {}, async () => ({ ok: true }))
  assert.equal(canApplyAccountTheme(startedAt), false, 'el guardado termino despues de pedir la lectura')
  assert.equal(canApplyAccountTheme(personalThemeVersion()), true, 'la lectura nueva si')
})

test('con un guardado en curso la lectura no se aplica, y la version sube al empezar el guardado', async () => {
  let finish: () => void = () => {}
  const before = personalThemeVersion()
  const saving = savePersonalTheme('dusk', null, () => {}, () => new Promise((resolve) => { finish = () => resolve({ ok: true }) }))
  assert.equal(isPersonalThemeWriting(), true)
  assert.equal(personalThemeVersion(), before + 1)
  assert.equal(canApplyAccountTheme(personalThemeVersion()), false, 'ni con la version nueva mientras hay un guardado en vuelo')
  finish()
  await saving
  assert.equal(canApplyAccountTheme(personalThemeVersion()), true)
})

test('cerrar sesion reinicia el estado: lo confirmado, los guardados en curso y la version no pasan al usuario siguiente', async () => {
  noteAccountTheme('matrix')
  let failOld: () => void = () => {}
  const applied: Array<string | null> = []
  const old = savePersonalTheme('dusk', 'matrix', (v) => applied.push(v), () => new Promise((resolve) => { failOld = () => resolve({ ok: false, code: 'NETWORK_ERROR' }) }))
  const staleRead = personalThemeVersion()
  resetPersonalThemeSync()
  assert.equal(isPersonalThemeWriting(), false)
  assert.equal(canApplyAccountTheme(staleRead), false, 'la lectura que venia de la sesion anterior se descarta')
  // El guardado del usuario anterior termina (mal) cuando ya hay otro usuario: no revierte ni cuenta como en curso.
  failOld()
  const result = await old
  assert.deepEqual(result, { ok: false, code: 'NETWORK_ERROR', reverted: false })
  assert.deepEqual(applied, ['dusk'], 'no se aplico ningun valor del usuario anterior al nuevo')
  assert.equal(isPersonalThemeWriting(), false, 'el contador de guardados no queda en negativo')
  // El usuario nuevo parte limpio: un fallo suyo vuelve a SU valor previo, no a lo confirmado por el anterior.
  const mine: Array<string | null> = []
  const failed = await savePersonalTheme('light', 'dark', (v) => mine.push(v), async () => ({ ok: false, code: 'X' }))
  assert.equal(failed.ok, false)
  assert.deepEqual(mine, ['light', 'dark'])
})

test('el verificador de sesion descarta las preferencias viejas y la sesion se limpia al cerrar', () => {
  const hook = src('hooks/useSessionVerifier.ts')
  assert.ok(hook.includes('const startedAt = personalThemeVersion()'))
  assert.ok(hook.includes('canApplyAccountTheme(startedAt)'))
  assert.ok(hook.indexOf('const startedAt') < hook.indexOf('await fetch'), 'la version se anota antes de pedir')
  assert.ok(hook.includes('setVerified(data.username)'), 'la sesion se verifica igual aunque se descarten las preferencias')
  const reset = src('store/sessionReset.ts')
  assert.ok(reset.includes("from '../lib/personalTheme'"))
  assert.equal((reset.match(/resetPersonalThemeSync\(\)/g) ?? []).length, 2, 'al cerrar sesion y al cambiar de usuario')
})

// ── 4. Flechas del selector con espera ──────────────────────────────────────────────────────────────────────────

function fakeTimers() {
  let nextId = 1
  const live = new Map<number, { at: number; fn: () => void }>()
  let time = 0
  const timers: SaverTimers = {
    set: (fn, ms) => { const id = nextId++; live.set(id, { at: time + ms, fn }); return id },
    clear: (handle) => { live.delete(handle as number) },
  }
  const advance = (ms: number) => {
    time += ms
    for (const [id, t] of [...live]) if (t.at <= time) { live.delete(id); t.fn() }
  }
  return { timers, advance, count: () => live.size }
}

test('createDebouncedSaver: gana el ultimo valor, solo guarda una vez y espera la pausa completa', () => {
  const clock = fakeTimers()
  const saved: string[] = []
  const saver = createDebouncedSaver<string>((v) => saved.push(v), PREFERENCE_SAVE_DEBOUNCE_MS, clock.timers)
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']) {
    saver.schedule(id)
    clock.advance(100)
  }
  assert.deepEqual(saved, [], 'barrer 10 temas no guarda mientras sigue el barrido')
  assert.equal(saver.hasPending(), true)
  clock.advance(PREFERENCE_SAVE_DEBOUNCE_MS)
  assert.deepEqual(saved, ['j'])
  assert.equal(saver.hasPending(), false)
  clock.advance(5000)
  assert.deepEqual(saved, ['j'])
})

test('createDebouncedSaver: flush guarda ya, cancel descarta, y sin pendiente no hace nada ni lanza', () => {
  const clock = fakeTimers()
  const saved: string[] = []
  const saver = createDebouncedSaver<string>((v) => saved.push(v), 400, clock.timers)
  assert.equal(saver.flush(), false)
  saver.schedule('x')
  assert.equal(saver.flush(), true)
  assert.deepEqual(saved, ['x'])
  assert.equal(clock.count(), 0, 'el temporizador se retiro')
  saver.schedule('y')
  saver.cancel()
  clock.advance(1000)
  assert.deepEqual(saved, ['x'])
  const bad = createDebouncedSaver<string>(() => { throw new Error('boom') }, 10, clock.timers)
  bad.schedule('z')
  assert.doesNotThrow(() => clock.advance(20))
})

test('la espera es de unos 400 ms y entre 300 y 500', () => {
  assert.equal(PREFERENCE_SAVE_DEBOUNCE_MS, 400)
})

test('ThemePicker: las flechas son vista previa, el clic o Enter confirma, y el sonido sigue en un solo camino', () => {
  const picker = src('organisms/ThemePicker.tsx')
  assert.ok(picker.includes("choose(THEME_IDS[next], 'preview')"))
  assert.ok(picker.includes('onSelect={() => choose(id)}'))
  assert.ok(picker.includes("mode: ThemeChangeMode = 'commit'"))
  assert.equal((picker.match(/onChange\(/g) ?? []).length, 1)
  assert.ok(picker.includes('playThemeSound(value, theme)'))
  assert.equal(/fetch|apiClient|setTimeout/.test(picker), false, 'el selector no guarda ni espera: lo hace quien lo usa')
})

test('usePersonalTheme: la vista previa se aplica ya, guarda con espera, el clic guarda sin esperar y se vacia al desmontar', () => {
  const hook = src('hooks/usePersonalTheme.ts')
  assert.ok(hook.includes('createDebouncedSaver<ThemeId>') && hook.includes('PREFERENCE_SAVE_DEBOUNCE_MS'))
  assert.ok(hook.includes("mode === 'preview'") && hook.includes('saver.schedule(theme)'))
  assert.ok(hook.includes('saver.cancel()') && hook.includes('void persist(theme)'), 'el clic cancela la espera y guarda ya')
  assert.ok(/return \(\) => \{\s*mounted\.current = false\s*saver\.flush\(\)/.test(hook), 'al desmontar se vacia sin perder el ultimo valor')
  assert.ok(hook.includes('base !== undefined && next === base'), 'una tanda que termina donde empezo no guarda')
  assert.equal(/useThemeSound|themeSound|Audio/.test(hook), false, 'guardar no suena')
  // Quien usa el selector personal pasa el modo por `choose`.
  assert.ok(src('organisms/PersonalScreens.tsx').includes('onChange={themeAccount.choose}'))
  assert.ok(src('organisms/ProjectScreens.tsx').includes('onChange={personalTheme.choose}'))
})

test('ButtonStylePicker: el estilo personal es local (sin servidor), no hay nada que esperar', () => {
  const picker = src('organisms/ButtonStylePicker.tsx')
  assert.equal(/fetch|apiClient|setTimeout/.test(picker), false)
  const hook = src('hooks/usePersonalButtonStyle.ts')
  assert.equal(/fetch|apiClient|apiUrl/.test(hook), false)
})

// ── 5. Sombra estatica en hex y bubble, isolation en glass y radar ─────────────────────────────────────────────────

const CSS = readFileSync(new URL('../src/styles/templates/chat-button-styles.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
function block(selector: string): string {
  const start = CSS.indexOf(`\n${selector} {`)
  assert.ok(start >= 0, `existe ${selector}`)
  return CSS.slice(start, CSS.indexOf('\n}', start))
}

test('hex: el drop-shadow esta en la capa estatica, no en el boton ni en nada que se anime', () => {
  assert.equal(/filter:/.test(block('.cbs--hex .cbs__btn')), false)
  assert.match(block('.cbs--hex .cbs__halo'), /filter:\s*drop-shadow/)
  assert.match(block('.cbs--hex .cbs__halo-shape'), /-webkit-clip-path: polygon\(/)
  assert.match(block('.cbs--hex .cbs__halo-shape'), /\n  clip-path: polygon\(/)
  assert.equal(/animation/.test(block('.cbs--hex .cbs__halo') + block('.cbs--hex .cbs__halo-shape')), false)
})

test('bubble: el boton solo se balancea, el drop-shadow y la silueta (cuerpo y cola) viven en la capa estatica', () => {
  const btn = block('.cbs--bubble .cbs__btn')
  assert.equal(/filter:/.test(btn), false)
  assert.ok(btn.includes('animation: suportum-cbs-sway'))
  assert.match(block('.cbs--bubble .cbs__halo'), /filter:\s*drop-shadow/)
  assert.equal(/animation/.test(block('.cbs--bubble .cbs__halo')), false)
  for (const [v, h] of [['bottom', 'right'], ['bottom', 'left'], ['top', 'right'], ['top', 'left']]) {
    const tail = block(`.cbs--bubble.corner-${v}.corner-${h} .cbs__halo-shape::after`)
    assert.ok(tail.includes('-webkit-clip-path') && tail.includes('\n  clip-path'), `${v}-${h}`)
  }
  assert.equal(/\.cbs__btn::after/.test(CSS.replace(/\.cbs--radar \.cbs__btn::after/g, '')), false, 'ya no hay cola en el boton')
})

test('ningun elemento con filter: drop-shadow se anima a si mismo ni lleva un hijo animado en estos estilos', () => {
  const rules = [...CSS.matchAll(/\n([^\n{}]+)\{([^}]*)\}/g)]
  const filtered = rules.filter((r) => /filter:\s*\n?\s*drop-shadow/.test(r[2]))
  assert.deepEqual(filtered.map((r) => r[1].trim()).sort(), ['.cbs--bubble .cbs__halo', '.cbs--hex .cbs__halo'])
  for (const r of filtered) assert.equal(/animation/.test(r[2]), false)
})

test('glass y radar aislan la capa de efecto para que Safari recorte al hijo animado', () => {
  assert.match(CSS, /\.cbs--glass \.cbs__fx \{[^}]*overflow: hidden;[^}]*isolation: isolate;/)
  assert.match(CSS, /\.cbs--radar \.cbs__fx \{[^}]*overflow: hidden;[^}]*isolation: isolate;/)
})

test('ChatButtonFace dibuja la capa de sombra solo en hex y bubble, antes del efecto, y es decorativa', () => {
  const face = src('atoms/ChatButtonFace.tsx')
  assert.ok(face.includes("new Set(['hex', 'bubble'])"))
  assert.ok(face.includes('<span aria-hidden="true" className="cbs__halo">') && face.includes('<span className="cbs__halo-shape" />'))
  assert.ok(face.indexOf('cbs__halo') < face.indexOf('cbs__fx" />'), 'la capa de sombra va debajo del efecto')
  assert.match(CSS, /\.cbs__halo \{[^}]*pointer-events: none;/)
})

test('beacon no se toca: ni su hoja ni su marcado mencionan las capas nuevas', () => {
  assert.equal(/cbs__halo/.test(src('templates/ChatButton.tsx')), false)
  assert.equal(/cbs__halo|isolation/.test(src('styles/templates/floating-widget.css')), false)
})

// ── Textos ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('los archivos nuevos o tocados de f48 no llevan em dash', () => {
  for (const f of [
    'lib/brandingStore.ts', 'lib/debouncedSaver.ts', 'lib/personalTheme.ts', 'providers/BrandingKeyContext.ts', 'hooks/usePersonalTheme.ts',
    'hooks/useSessionVerifier.ts', 'hooks/useProjectBrandingPublic.ts', 'hooks/useProjectSettings.ts', 'organisms/ThemePicker.tsx',
    'atoms/ChatButtonFace.tsx', 'styles/templates/chat-button-styles.css', 'store/sessionReset.ts',
  ]) assert.equal(src(f).includes(EM_DASH), false, f)
  assert.equal(readFileSync(new URL('./reviewFixes.test.mts', import.meta.url), 'utf8').includes(EM_DASH), false)
})
