// f46: tema global del proyecto y tema personal de la cuenta. Capas (personal, proyecto, prop, defecto), marca publica con `theme`,
// cache local (`suportum:theme`), guardado optimista en la cuenta, interruptor Personal | Global con el aviso de alcance, insignia de
// por defecto efectiva, el sonido de Stranger Things solo al elegir, y textos es y en. Los componentes TSX no se importan en Node:
// su cableado se verifica sobre la fuente.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, test } from 'node:test'
import {
  DEFAULT_THEME,
  THEME_IDS,
  isDefaultTheme,
  resolveTheme,
} from '../src/lib/themes.ts'
import { cacheTheme, readCachedTheme, resolveInitialTheme } from '../src/lib/themeStorage.ts'
import {
  getCachedBranding,
  loadBranding,
  parseBranding,
  resetBrandingCache,
  setCachedTheme,
  subscribeBranding,
} from '../src/lib/brandingStore.ts'
import {
  isPersonalThemeWriting,
  noteAccountTheme,
  parseAccountTheme,
  resetPersonalThemeSync,
  savePersonalTheme,
} from '../src/lib/personalTheme.ts'
import {
  DEFAULT_THEME_SCOPE,
  THEME_SCOPES,
  initialGlobalDraft,
  isThemeReady,
  shouldSendGlobalTheme,
} from '../src/lib/themeScope.ts'
import { LEGACY_KEYS, STORAGE_KEYS, setPersistence, setStorageBackend, type StorageBackend } from '../src/lib/safeStorage.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

const src = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const API = 'https://chat.example.test'
const EM_DASH = String.fromCharCode(0x2014)

function fakeStorage(seed: Record<string, string> = {}): StorageBackend & { data: Map<string, string> } {
  const data = new Map(Object.entries(seed))
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v) },
    removeItem: (k) => { data.delete(k) },
  }
}

beforeEach(() => {
  setPersistence(true)
  setStorageBackend(null)
  resetBrandingCache()
  resetPersonalThemeSync()
})
afterEach(() => {
  setPersistence(true)
  setStorageBackend(null)
  resetBrandingCache()
  resetPersonalThemeSync()
})

// ── resolveTheme ────────────────────────────────────────────────────────────────────────────────

test('resolveTheme: personal, luego proyecto, luego prop, luego crew-dragon', () => {
  assert.equal(resolveTheme({ personal: 'dark', project: 'matrix', prop: 'light' }), 'dark')
  assert.equal(resolveTheme({ personal: null, project: 'matrix', prop: 'light' }), 'matrix')
  assert.equal(resolveTheme({ project: 'matrix' }), 'matrix')
  assert.equal(resolveTheme({ personal: undefined, project: undefined, prop: 'light' }), 'light')
  assert.equal(resolveTheme({}), 'crew-dragon')
  assert.equal(resolveTheme(), 'crew-dragon')
  assert.equal(DEFAULT_THEME, 'crew-dragon')
})

test('resolveTheme: todas las combinaciones de capas presentes y ausentes siguen la precedencia', () => {
  const layers = ['dark', 'matrix', 'light'] as const
  for (let mask = 0; mask < 8; mask++) {
    const input = {
      personal: mask & 1 ? layers[0] : null,
      project: mask & 2 ? layers[1] : null,
      prop: mask & 4 ? layers[2] : null,
    }
    const expected = mask & 1 ? 'dark' : mask & 2 ? 'matrix' : mask & 4 ? 'light' : 'crew-dragon'
    assert.equal(resolveTheme(input), expected, `mascara ${mask}`)
  }
})

test('resolveTheme: basura, vacios y otros tipos cuentan como "no hay", y dark-dragon vale como crew-dragon', () => {
  const junk = ['', '   ', 'raro', 'DARK', 'theme-dark', 'toString', '__proto__', 0, 1, true, false, {}, [], () => 1, NaN]
  for (const bad of junk) {
    assert.equal(resolveTheme({ personal: bad, project: 'matrix' }), 'matrix', String(bad))
    assert.equal(resolveTheme({ personal: bad, project: bad, prop: 'light' }), 'light', String(bad))
    assert.equal(resolveTheme({ personal: bad, project: bad, prop: bad }), 'crew-dragon', String(bad))
  }
  assert.equal(resolveTheme({ personal: 'dark-dragon', project: 'matrix' }), 'crew-dragon')
  assert.equal(resolveTheme({ project: 'dark-dragon', prop: 'light' }), 'crew-dragon')
  assert.equal(resolveTheme({ prop: 'dark-dragon' }), 'crew-dragon')
  assert.equal(resolveTheme({ personal: '  light  ' }), 'light')
  assert.doesNotThrow(() => resolveTheme(null))
})

test('isDefaultTheme sigue al tema por defecto efectivo y solo marca uno', () => {
  assert.deepEqual(THEME_IDS.filter((id) => isDefaultTheme(id)), ['crew-dragon'])
  for (const eff of THEME_IDS) {
    assert.deepEqual(THEME_IDS.filter((id) => isDefaultTheme(id, eff)), [eff])
  }
  // El tema por defecto efectivo es el del proyecto, o la prop, o crew-dragon (nunca el personal).
  assert.equal(resolveTheme({ project: 'matrix', prop: 'light' }), 'matrix')
  assert.equal(resolveTheme({ prop: 'light' }), 'light')
})

// ── Marca publica con `theme` ───────────────────────────────────────────────────────────────────

test('parseBranding lee theme, lo normaliza y tolera un backend viejo que no lo manda', () => {
  assert.equal(parseBranding(API, { theme: 'matrix' }).theme, 'matrix')
  assert.equal(parseBranding(API, { theme: ' Matrix ' }).theme, null, 'mayusculas no son un id')
  assert.equal(parseBranding(API, { theme: 'dark-dragon' }).theme, 'crew-dragon')
  for (const bad of [undefined, null, '', 'raro', 7, {}, []]) assert.equal(parseBranding(API, { theme: bad }).theme, null, String(bad))
  assert.equal(parseBranding(API, { logo_url: null, project_name: 'Acme' }).theme, null, 'backend viejo sin theme')
  assert.equal(parseBranding(API, null).theme, null)
})

test('loadBranding trae el tema del proyecto, y si la peticion falla queda sin tema', async () => {
  const ok = await loadBranding(API, '', async () => ({ json: async () => ({ project_name: 'Acme', theme: 'dusk' }) }))
  assert.equal(ok.theme, 'dusk')
  assert.equal(getCachedBranding(API)?.theme, 'dusk')
  resetBrandingCache()
  const failed = await loadBranding(API, '', async () => { throw new Error('red') })
  assert.equal(failed.theme, null)
})

test('setCachedTheme actualiza la marca cacheada, avisa solo si cambia y no hace nada sin cache', async () => {
  setCachedTheme(API, '', 'matrix')
  assert.equal(getCachedBranding(API), undefined, 'sin cache no crea nada')
  await loadBranding(API, '', async () => ({ json: async () => ({ project_name: 'Acme' }) }))
  let notified = 0
  const off = subscribeBranding(() => { notified++ })
  setCachedTheme(API, '', 'matrix')
  assert.equal(getCachedBranding(API)?.theme, 'matrix')
  assert.equal(notified, 1)
  setCachedTheme(API, '', 'matrix')
  assert.equal(notified, 1, 'el mismo valor no avisa')
  setCachedTheme(API, '', 'dark-dragon')
  assert.equal(getCachedBranding(API)?.theme, 'crew-dragon')
  setCachedTheme(API, '', 'raro')
  assert.equal(getCachedBranding(API)?.theme, null, 'un valor invalido deja sin tema del proyecto')
  setCachedTheme(API, '', null)
  assert.equal(notified, 3, 'null sobre null no avisa')
  assert.equal(getCachedBranding(API)?.projectName, 'Acme', 'el resto de la marca no cambia')
  off()
})

// ── Cache local de la eleccion personal ─────────────────────────────────────────────────────────

test('cacheTheme escribe el id actual, borra con null y devuelve lo aplicado', () => {
  const s = fakeStorage()
  setStorageBackend(s)
  assert.equal(cacheTheme('dusk'), 'dusk')
  assert.equal(s.data.get(STORAGE_KEYS.theme), 'dusk')
  assert.equal(cacheTheme('dark-dragon'), 'crew-dragon')
  assert.equal(s.data.get(STORAGE_KEYS.theme), 'crew-dragon')
  assert.equal(cacheTheme(null), null)
  assert.equal(s.data.has(STORAGE_KEYS.theme), false, 'sin preferencia en la cuenta se borra la cache')
  assert.equal(cacheTheme('raro' as never), null)
  assert.equal(s.data.has(STORAGE_KEYS.theme), false)
})

test('cache local: leerla no escribe, respeta persist apagado y lee el id viejo y la clave heredada', () => {
  const s = fakeStorage({ [STORAGE_KEYS.theme]: 'matrix' })
  setStorageBackend(s)
  assert.equal(readCachedTheme(), 'matrix')
  assert.equal(readCachedTheme(false), null, 'persist apagado no lee')
  assert.equal(cacheTheme('dusk', false), 'dusk', 'persist apagado aplica pero no escribe')
  assert.equal(s.data.get(STORAGE_KEYS.theme), 'matrix')
  assert.equal(cacheTheme(null, false), null)
  assert.equal(s.data.get(STORAGE_KEYS.theme), 'matrix', 'persist apagado tampoco borra')
  setStorageBackend(fakeStorage({ [STORAGE_KEYS.theme]: 'dark-dragon' }))
  assert.equal(readCachedTheme(), 'crew-dragon')
  setStorageBackend(fakeStorage({ [LEGACY_KEYS.theme]: 'light' }))
  assert.equal(readCachedTheme(), 'light')
  setStorageBackend(fakeStorage({ [STORAGE_KEYS.theme]: 'basura' }))
  assert.equal(readCachedTheme(), null)
  setStorageBackend({ getItem: () => { throw new Error('bloqueado') }, setItem: () => { throw new Error('bloqueado') }, removeItem: () => { throw new Error('bloqueado') } })
  assert.equal(readCachedTheme(), null)
  assert.doesNotThrow(() => cacheTheme('dusk'))
  assert.doesNotThrow(() => cacheTheme(null))
})

test('resolveInitialTheme usa la cache personal, luego el proyecto, la prop y el defecto', () => {
  setStorageBackend(fakeStorage({ [STORAGE_KEYS.theme]: 'dusk' }))
  assert.equal(resolveInitialTheme('light', true, 'matrix'), 'dusk')
  setStorageBackend(fakeStorage())
  assert.equal(resolveInitialTheme('light', true, 'matrix'), 'matrix')
  assert.equal(resolveInitialTheme('light', true, null), 'light')
  assert.equal(resolveInitialTheme(undefined, true, null), 'crew-dragon')
})

// ── Lectura de la cuenta y guardado optimista ───────────────────────────────────────────────────

test('parseAccountTheme: con preferences lee el tema (o ninguno), sin preferences no se sabe nada', () => {
  assert.deepEqual(parseAccountTheme({ username: 'ana', preferences: { theme: 'matrix' } }), { theme: 'matrix' })
  assert.deepEqual(parseAccountTheme({ preferences: { theme: 'dark-dragon' } }), { theme: 'crew-dragon' })
  assert.deepEqual(parseAccountTheme({ preferences: { theme: null } }), { theme: null })
  assert.deepEqual(parseAccountTheme({ preferences: {} }), { theme: null })
  assert.deepEqual(parseAccountTheme({ preferences: { theme: 'raro' } }), { theme: null })
  assert.deepEqual(parseAccountTheme({ preferences: { theme: 7 } }), { theme: null })
  for (const old of [{}, { username: 'ana' }, { preferences: null }, { preferences: 'x' }, { preferences: [] }, { preferences: 7 }, null, undefined, 'texto', 5]) {
    assert.equal(parseAccountTheme(old), null, JSON.stringify(old))
  }
})

test('savePersonalTheme aplica al instante, guarda en la cuenta y, si falla, vuelve al valor anterior con el codigo', async () => {
  const applied: Array<string | null> = []
  const sent: Array<string | null> = []
  const ok = await savePersonalTheme('matrix', null, (v) => applied.push(v), async (v) => { sent.push(v); return { ok: true } })
  assert.deepEqual(ok, { ok: true })
  assert.deepEqual([...applied], ['matrix'])
  assert.deepEqual([...sent], ['matrix'])

  applied.length = 0
  const failed = await savePersonalTheme('dusk', 'matrix', (v) => applied.push(v), async () => ({ ok: false as const, code: 'RATE_LIMITED' }))
  assert.deepEqual(failed, { ok: false, code: 'RATE_LIMITED', reverted: true })
  assert.deepEqual([...applied], ['dusk', 'matrix'], 'se aplico y se revirtio al ultimo guardado')
})

test('savePersonalTheme: quitar la eleccion envia null y, si falla, la restaura', async () => {
  const applied: Array<string | null> = []
  const sent: Array<string | null> = []
  noteAccountTheme('dusk')
  const bad = await savePersonalTheme(null, 'dusk', (v) => applied.push(v), async (v) => { sent.push(v); return { ok: false, code: 'NETWORK_ERROR' } })
  assert.deepEqual([...sent], [null])
  assert.deepEqual(bad, { ok: false, code: 'NETWORK_ERROR', reverted: true })
  assert.deepEqual([...applied], [null, 'dusk'])
})

test('savePersonalTheme: un send que lanza se trata como fallo, sin lanzar', async () => {
  const applied: Array<string | null> = []
  const result = await savePersonalTheme('dusk', 'matrix', (v) => applied.push(v), async () => { throw new Error('boom') })
  assert.deepEqual(result, { ok: false, code: 'INTERNAL_ERROR', reverted: true })
  assert.deepEqual([...applied], ['dusk', 'matrix'])
  assert.equal(isPersonalThemeWriting(), false)
})

test('savePersonalTheme: cambios cruzados, un fallo viejo no pisa la eleccion posterior ni vuelve a un valor que nunca se guardo', async () => {
  noteAccountTheme('light')
  const applied: Array<string | null> = []
  let failB: (() => void) | undefined
  const b = savePersonalTheme('dusk', 'light', (v) => applied.push(v), () => new Promise((resolve) => { failB = () => resolve({ ok: false, code: 'NETWORK_ERROR' }) }))
  assert.equal(isPersonalThemeWriting(), true, 'con un guardado en curso la cuenta no pisa la eleccion')
  const c = await savePersonalTheme('matrix', 'dusk', (v) => applied.push(v), async () => ({ ok: true }))
  assert.deepEqual(c, { ok: true })
  failB?.()
  const resultB = await b
  assert.deepEqual(resultB, { ok: false, code: 'NETWORK_ERROR', reverted: false }, 'el viejo no revierte')
  assert.deepEqual([...applied], ['dusk', 'matrix'], 'la eleccion mas reciente queda')
  assert.equal(isPersonalThemeWriting(), false)

  // Si el ultimo falla, se vuelve al ultimo valor realmente guardado (matrix), no al anterior visible.
  const d = await savePersonalTheme('dark', 'matrix', (v) => applied.push(v), async () => ({ ok: false as const, code: 'X' }))
  assert.equal(d.ok, false)
  assert.equal(applied.at(-1), 'matrix')
})

// ── Alcance Personal | Global ───────────────────────────────────────────────────────────────────

test('el interruptor arranca en Personal y ofrece Personal y Global', () => {
  assert.equal(DEFAULT_THEME_SCOPE, 'personal')
  assert.deepEqual([...THEME_SCOPES], ['personal', 'global'])
})

test('shouldSendGlobalTheme: solo si el admin toco el selector global y difiere del guardado', () => {
  assert.equal(shouldSendGlobalTheme(false, 'dusk', 'matrix'), false, 'sin tocar no se envia')
  assert.equal(shouldSendGlobalTheme(true, 'dusk', 'matrix'), true)
  assert.equal(shouldSendGlobalTheme(true, 'matrix', 'matrix'), false, 'igual al guardado no cambia')
  assert.equal(shouldSendGlobalTheme(true, 'crew-dragon', 'dark-dragon'), false, 'el id viejo guardado es el mismo tema')
  assert.equal(shouldSendGlobalTheme(true, 'crew-dragon', undefined), true, 'sin tema guardado una eleccion explicita se guarda')
  assert.equal(shouldSendGlobalTheme(true, 'crew-dragon', null), true)
  assert.equal(shouldSendGlobalTheme(true, 'raro', 'matrix'), false)
  assert.equal(shouldSendGlobalTheme(true, null, 'matrix'), false)
})

test('initialGlobalDraft y isThemeReady', () => {
  assert.equal(initialGlobalDraft('matrix', 'light'), 'matrix')
  assert.equal(initialGlobalDraft('dark-dragon', 'light'), 'crew-dragon')
  assert.equal(initialGlobalDraft(undefined, 'light'), 'light')
  assert.equal(initialGlobalDraft('raro', 'light'), 'light')
  assert.equal(isThemeReady(true, false), true, 'con eleccion personal en cache pinta sin esperar la marca')
  assert.equal(isThemeReady(false, true), true)
  assert.equal(isThemeReady(false, false), false, 'sin cache personal espera a la marca para no saltar')
})

// ── Cableado en la fuente ───────────────────────────────────────────────────────────────────────

test('ThemeProvider aplica las capas, lee la marca del proyecto y solo escribe la cache al aplicar la eleccion personal', () => {
  const provider = src('providers/ThemeProvider.tsx')
  assert.ok(provider.includes('resolveTheme({ personal: personalTheme, project: projectTheme, prop: initialTheme })'))
  assert.ok(provider.includes('resolveTheme({ project: projectTheme, prop: initialTheme })'))
  assert.ok(provider.includes('useProjectBrandingPublic(apiUrl)'))
  assert.ok(provider.includes('useState<ThemeId | null>(() => readCachedTheme(persist))'), 'la cache se lee al montar, sin red')
  assert.equal((provider.match(/cacheTheme\(/g) ?? []).length, 1, 'un solo punto de escritura de la cache')
  assert.ok(provider.includes('className={`theme-${theme}`}'))
  assert.ok(provider.includes('BRANDING_WAIT_MS') && provider.includes('isThemeReady('))
  const widget = src('templates/FloatingWidget.tsx')
  assert.ok(widget.includes('<ThemeProvider initialTheme={theme} apiUrl={rest.apiUrl}>'))
  assert.ok(widget.includes('positionReady && styleReady && themeReady ? <ChatButton'), 'el boton espera al tema: sin parpadeo de crew-dragon')
})

test('useProjectSettings ya no escribe el tema en el storage: solo actualiza la cache de marca', () => {
  const hook = src('hooks/useProjectSettings.ts')
  assert.equal(hook.includes('useTheme'), false)
  assert.equal(/setTheme\(/.test(hook), false)
  assert.equal(hook.includes('themeStorage') || hook.includes('storeTheme') || hook.includes('cacheTheme'), false)
  assert.ok(hook.includes('setCachedTheme(apiUrl, brandingKey, parsed.settings?.theme)'), 'al leer el proyecto')
  assert.ok(hook.includes("'theme' in data.settings"), 'al guardar un tema')
  assert.ok(hook.includes('setCachedTheme(apiUrl, brandingKey, parsed ? parsed.settings?.theme : data.settings.theme)'))
})

test('la sesion carga la preferencia de la cuenta desde /auth/me sin tocar el sonido', () => {
  const hook = src('hooks/useSessionVerifier.ts')
  assert.ok(hook.includes('parseAccountTheme(data)'))
  assert.ok(hook.includes('canApplyAccountTheme(startedAt)'), 'no pisa un guardado en curso ni una lectura vieja')
  assert.ok(hook.includes('applyTheme.current(account.theme)'))
  assert.equal(/useThemeSound|themeSound|Audio/.test(hook), false, 'hidratar la cuenta no suena')
  const provider = src('providers/ThemeProvider.tsx')
  assert.equal(/useThemeSound|themeSound|Audio/.test(provider), false)
})

test('tema personal: el hook guarda en la cuenta con PATCH /auth/me/preferences y no lanza', () => {
  const hook = src('hooks/usePersonalTheme.ts')
  assert.ok(hook.includes("'/api/v1/auth/me/preferences'"))
  assert.ok(hook.includes('apiClient.patch<unknown>(PREFERENCES_PATH, { theme: value })'))
  assert.ok(hook.includes('savePersonalTheme('))
  assert.equal(/\bthrow\b/.test(hook), false)
  assert.ok(hook.includes("err instanceof ApiError ? err.code : 'NETWORK_ERROR'"))
})

test('pantalla personal: guarda en la cuenta al instante, avisa si falla y ofrece "Usar el del proyecto"', () => {
  const body = src('organisms/PersonalScreens.tsx')
  const screen = body.slice(body.indexOf('function PersonalAppearanceContent'), body.indexOf('/** Chat y notificaciones'))
  assert.ok(screen.includes('usePersonalTheme()'))
  assert.ok(screen.includes('onChange={themeAccount.choose}'))
  assert.ok(screen.includes("t('settings.themeUseProject')") && screen.includes('themeAccount.personal === null') && screen.includes('onClick: themeAccount.reset'))
  assert.ok(screen.includes('<FeedbackBanner feedback={themeError}'))
  assert.ok(screen.includes('errorText(t, themeAccount.error)'))
  assert.equal(/setTheme/.test(screen), false, 'ya no se guarda solo en el dispositivo')
  assert.equal(screen.includes('SegmentedControl'), false, 'cliente y agente no ven el interruptor')
  assert.equal(screen.includes('ThemeGlobalDialog'), false)
})

test('pantalla del admin: interruptor Personal | Global (inicial Personal), icono y aviso en Global, modal al guardar un global distinto', () => {
  const body = src('organisms/ProjectScreens.tsx')
  const form = body.slice(body.indexOf('function AppearanceForm'), body.indexOf('// ── Identidad'))
  assert.ok(form.includes('useState<ThemeScope>(DEFAULT_THEME_SCOPE)'))
  assert.ok(form.includes('<SegmentedControl<ThemeScope>') && form.includes("t('settings.themeScope.label')"))
  assert.ok(form.includes("...(value === 'global' ? { icon: TriangleAlert } : {})"), 'la opcion Global lleva el icono de advertencia')
  assert.match(form, /scope === 'global' && \(\s*<p className="theme-scope__notice" role="note">\s*<TriangleAlert/)
  assert.ok(form.includes("t('settings.themeScope.globalNotice')"))
  // El interruptor va encima del selector.
  assert.ok(form.indexOf('<SegmentedControl<ThemeScope>') < form.indexOf('<ThemePicker'))
  // Personal: misma logica que cliente y agente. Global: borrador del formulario, nunca aplica el tema ni lo guarda al elegir.
  assert.ok(form.includes('onChange={personalTheme.choose}') && form.includes('onClick: personalTheme.reset'))
  assert.ok(form.includes('setTheme(id); setThemeTouched(true)'))
  assert.equal(/applyTheme|applyPersonalTheme|setTheme: /.test(form), false, 'el borrador global no cambia el tema que se ve')
  // Guardar: solo si el global cambio abre el aviso y no envia nada; solo al confirmar se guarda, y `theme` solo viaja si cambio.
  assert.ok(form.includes('shouldSendGlobalTheme(themeTouched, theme, savedGlobal)'))
  assert.match(form, /if \(sendGlobalTheme\) \{[\s\S]*?setScopeAsk\([\s\S]*?return\s*\}\s*void save\(\)/)
  assert.ok(form.includes('...(sendGlobalTheme ? { theme } : {})'))
  assert.ok(form.includes('<ThemeGlobalDialog') && form.includes('onApply={() => { void save() }}') && form.includes('returnFocusTo={scopeAsk.opener}'))
  assert.equal((form.match(/updateSettings\(/g) ?? []).length, 1, 'un unico envio, dentro de save')
  assert.ok(form.indexOf('const save = async') < form.indexOf('const submit ='))
})

test('el dialogo de alcance es el dialogo existente: foco en Cancelar, Escape y fondo cancelan, guarda solo al confirmar', () => {
  const dialog = src('molecules/ThemeGlobalDialog.tsx')
  assert.ok(dialog.includes('<ConfirmDialog') && dialog.includes('dismissOnOutside') && dialog.includes('tone="warning"'))
  assert.ok(dialog.includes('returnFocusTo={returnFocusTo}'))
  assert.ok(dialog.includes('if (apply) actions.current.onApply()'), 'cancelar no llama a onApply')
  const base = src('molecules/ConfirmDialog.tsx')
  assert.ok(base.includes('cancelRef.current?.focus()') && base.includes("e.key === 'Escape'") && base.includes('returnFocusTo'))
  assert.equal(dialog.includes('style={{'), false)
})

test('SegmentedControl admite un icono decorativo y el interruptor sigue siendo un radiogrupo', () => {
  const seg = src('molecules/SegmentedControl.tsx')
  assert.ok(seg.includes('role="radiogroup"') && seg.includes('role="radio"') && seg.includes('aria-checked={checked}'))
  assert.ok(seg.includes('icon?: LucideIcon') && seg.includes('aria-hidden="true"'))
})

test('ThemeCard marca el tema por defecto efectivo que da el proveedor, y el selector solo suena al elegir', () => {
  const card = src('molecules/ThemeCard.tsx')
  assert.ok(card.includes('const { defaultTheme } = useTheme()') && card.includes('isDefaultTheme(themeId, defaultTheme)'))
  assert.ok(card.includes("t('settings.themes.default')"))
  const picker = src('organisms/ThemePicker.tsx')
  assert.equal((picker.match(/onChange\(/g) ?? []).length, 1, 'toda eleccion pasa por choose (sonido)')
  assert.ok(picker.includes('playThemeSound(value, theme)'))
  assert.ok(picker.includes('reset.onClick') && picker.includes('disabled={reset.disabled}'))
})

test('el CSS nuevo respeta el aislamiento: sin hover fuera de (hover: hover), tokens de tema y 44 px tactiles', () => {
  const css = src('styles/molecules/settings.css')
  const block = css.slice(css.indexOf('/* ── Selector de tema: accion de restablecer'), css.indexOf('/* ── Cuadricula de microapps'))
  assert.ok(block.length > 100)
  assert.ok(block.includes('min-height: 44px'))
  assert.match(block, /@media \(hover: hover\) \{\s*\.theme-picker__reset:not\(:disabled\):hover/)
  assert.equal(/:hover/.test(block.replace(/@media \(hover: hover\) \{[\s\S]*?\n\}/, '')), false)
  assert.equal(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsl\(/.test(block), false)
  assert.equal(/@property/.test(block), false)
})

// ── Textos ──────────────────────────────────────────────────────────────────────────────────────

function pick(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[key] : undefined), obj)
}

test('textos es y en: claves completas y simetricas, sin em dash, con las etiquetas pedidas', () => {
  const keys = [
    'settings.themeUseProject',
    'settings.themeScope.label', 'settings.themeScope.personal', 'settings.themeScope.global',
    'settings.themeScope.hintPersonal', 'settings.themeScope.hintGlobal', 'settings.themeScope.hintGlobalCovered',
    'settings.themeScope.hintGlobalVisible', 'settings.themeScope.globalNotice',
    'settings.themeScope.confirm.title', 'settings.themeScope.confirm.body', 'settings.themeScope.confirm.cancel',
    'settings.themeScope.confirm.confirm', 'settings.themeScope.confirm.busy', 'settings.themeScope.confirm.error',
    'settings.appearance.hints.themePersonal', 'errors.THEME_INVALID',
  ]
  for (const key of keys) {
    assert.equal(typeof pick(en, key), 'string', `en ${key}`)
    assert.equal(typeof pick(es, key), 'string', `es ${key}`)
    assert.notEqual(String(pick(en, key)).trim(), '', `en ${key}`)
    assert.notEqual(String(pick(es, key)).trim(), '', `es ${key}`)
    assert.equal(String(pick(en, key)).includes(EM_DASH), false, `en ${key}`)
    assert.equal(String(pick(es, key)).includes(EM_DASH), false, `es ${key}`)
  }
  assert.deepEqual(Object.keys(en.settings.themeScope), Object.keys(es.settings.themeScope))
  assert.deepEqual(Object.keys(en.settings.themeScope.confirm), Object.keys(es.settings.themeScope.confirm))
  assert.equal(en.settings.themeScope.personal, 'Personal')
  assert.equal(en.settings.themeScope.global, 'Global')
  assert.equal(es.settings.themeScope.personal, 'Personal')
  assert.equal(es.settings.themeScope.global, 'Global')
  assert.equal(en.settings.themeScope.confirm.confirm, 'Apply to Everyone')
  assert.equal(es.settings.themeScope.confirm.confirm, 'Aplicar a Todos')
  assert.equal(en.settings.themeUseProject, 'Use the project default')
  assert.equal(es.settings.themeUseProject, 'Usar el del proyecto')
  assert.match(es.settings.themeScope.confirm.body, /TODOS/)
  assert.match(en.settings.themeScope.confirm.body, /EVERYONE/)
  for (const lang of [en, es]) {
    assert.match(lang.settings.themeScope.hintGlobal, /\{theme\}/)
    assert.match(lang.settings.themeScope.hintGlobalCovered, /\{personal\}/)
    assert.equal('theme' in lang.settings.appearance.hints, false, 'el texto viejo "se aplica al instante" ya no existe')
  }
  assert.deepEqual(Object.keys(en.settings.appearance.hints), Object.keys(es.settings.appearance.hints))
})

test('ningun archivo nuevo del f46 lleva em dash ni estilos en linea', () => {
  const files = [
    'lib/personalTheme.ts', 'lib/themeScope.ts', 'hooks/usePersonalTheme.ts', 'molecules/ThemeGlobalDialog.tsx',
    'providers/ThemeProvider.tsx', 'hooks/useSessionVerifier.ts', 'organisms/ThemePicker.tsx', 'molecules/SegmentedControl.tsx',
  ]
  for (const f of files) {
    const text = src(f)
    assert.equal(text.includes(EM_DASH), false, f)
    assert.equal(/style=\{\{/.test(text), false, f)
  }
  assert.equal(readFileSync(new URL('../tests/themeScope.test.mts', import.meta.url), 'utf8').includes(EM_DASH), false)
})
