// Sonido de Stranger Things al elegir el tema (f43): suena solo por eleccion del usuario en el selector, una vez, respetando la
// preferencia de sonido, sin lanzar y sin tocar `Audio` al montar ni al leer el tema del storage o del proyecto.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { PKG_ROOT } from './helpers/css.mts'
import { createThemeSoundPlayer, shouldPlayThemeSound, type ThemeAudio } from '../src/lib/themeSound.ts'
import { resolveInitialTheme } from '../src/lib/themeStorage.ts'
import { STORAGE_KEYS, setPersistence, setStorageBackend } from '../src/lib/safeStorage.ts'
import { THEME_IDS, normalizeTheme, parseTheme } from '../src/lib/themes.ts'

type Listener = () => void

/** Audio falso: cuenta las llamadas a play y deja disparar `ended` y `error` a mano. */
class FakeAudio implements ThemeAudio {
  static created: FakeAudio[] = []
  plays = 0
  private listeners = new Map<string, Listener[]>()
  private readonly behavior: 'ok' | 'reject' | 'throw' | 'sync'
  constructor(behavior: 'ok' | 'reject' | 'throw' | 'sync' = 'ok') { this.behavior = behavior; FakeAudio.created.push(this) }
  play(): Promise<unknown> | unknown {
    this.plays++
    if (this.behavior === 'reject') return Promise.reject(new Error('NotAllowedError'))
    if (this.behavior === 'throw') throw new Error('sin audio')
    if (this.behavior === 'sync') return undefined
    return Promise.resolve()
  }
  addEventListener(type: 'ended' | 'error', listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }
  fire(type: 'ended' | 'error'): void { for (const l of this.listeners.get(type) ?? []) l() }
}

function makePlayer(opts: { enabled?: boolean; behavior?: 'ok' | 'reject' | 'throw' | 'sync'; audio?: boolean } = {}) {
  let enabled = opts.enabled ?? true
  const player = createThemeSoundPlayer({
    createAudio: () => (opts.audio === false ? null : new FakeAudio(opts.behavior ?? 'ok')),
    isEnabled: () => enabled,
  })
  return { player, setEnabled: (v: boolean) => { enabled = v } }
}

beforeEach(() => {
  FakeAudio.created = []
  setPersistence(true)
  setStorageBackend(null)
})
afterEach(() => { setStorageBackend(null) })

test('shouldPlayThemeSound: solo al llegar a Stranger Things desde otro tema', () => {
  for (const from of THEME_IDS) {
    for (const to of THEME_IDS) {
      assert.equal(shouldPlayThemeSound(from, to), to === 'stranger-things' && from !== to, `${from} a ${to}`)
    }
  }
})

test('suena una vez al elegir Stranger Things', async () => {
  const { player } = makePlayer()
  assert.equal(await player.play('dark', 'stranger-things'), true)
  assert.equal(FakeAudio.created.length, 1)
  assert.equal(FakeAudio.created[0].plays, 1)
})

test('no suena al elegir cualquier otro tema', async () => {
  const { player } = makePlayer()
  for (const id of THEME_IDS.filter((x) => x !== 'stranger-things')) {
    assert.equal(await player.play('stranger-things', id), false, id)
    assert.equal(await player.play('crew-dragon', id), false, id)
  }
  assert.equal(FakeAudio.created.length, 0)
})

test('no suena al volver a elegir el tema que ya esta activo', async () => {
  const { player } = makePlayer()
  assert.equal(await player.play('stranger-things', 'stranger-things'), false)
  assert.equal(FakeAudio.created.length, 0)
})

test('no suena con el sonido apagado y vuelve a sonar al encenderlo', async () => {
  const { player, setEnabled } = makePlayer({ enabled: false })
  assert.equal(await player.play('dark', 'stranger-things'), false)
  assert.equal(FakeAudio.created.length, 0)
  setEnabled(true)
  assert.equal(await player.play('dark', 'stranger-things'), true)
  assert.equal(FakeAudio.created.length, 1)
})

test('no se apila ni se reinicia mientras suena, y al terminar puede sonar de nuevo', async () => {
  const { player } = makePlayer()
  assert.equal(await player.play('dark', 'stranger-things'), true)
  assert.equal(player.isPlaying(), true)
  assert.equal(await player.play('light', 'stranger-things'), false)
  assert.equal(await player.play('matrix', 'stranger-things'), false)
  assert.equal(FakeAudio.created.length, 1, 'un solo elemento')
  assert.equal(FakeAudio.created[0].plays, 1, 'una sola reproduccion')
  FakeAudio.created[0].fire('ended')
  assert.equal(player.isPlaying(), false)
  assert.equal(await player.play('dark', 'stranger-things'), true)
  assert.equal(FakeAudio.created.length, 2)
})

test('un error del elemento libera el reproductor', async () => {
  const { player } = makePlayer()
  assert.equal(await player.play('dark', 'stranger-things'), true)
  FakeAudio.created[0].fire('error')
  assert.equal(player.isPlaying(), false)
  assert.equal(await player.play('dark', 'stranger-things'), true)
})

test('un fallo de play() no lanza: rechazo del navegador, excepcion sincrona o ausencia de Audio dan false', async () => {
  for (const behavior of ['reject', 'throw'] as const) {
    const { player } = makePlayer({ behavior })
    assert.equal(await player.play('dark', 'stranger-things'), false, behavior)
    assert.equal(player.isPlaying(), false, `${behavior}: el reproductor queda libre`)
  }
  const none = makePlayer({ audio: false })
  assert.equal(await none.player.play('dark', 'stranger-things'), false)
  assert.equal(none.player.isPlaying(), false)
  // Un play() sin promesa (navegadores viejos) cuenta como iniciado
  assert.equal(await makePlayer({ behavior: 'sync' }).player.play('dark', 'stranger-things'), true)
})

test('un createAudio que lanza tampoco rompe', async () => {
  const player = createThemeSoundPlayer({ createAudio: () => { throw new Error('Audio no disponible') }, isEnabled: () => true })
  assert.equal(await player.play('dark', 'stranger-things'), false)
  assert.equal(player.isPlaying(), false)
})

test('crear el reproductor no crea ningun Audio: la creacion es perezosa y solo al sonar', () => {
  let created = 0
  createThemeSoundPlayer({ createAudio: () => { created++; return null }, isEnabled: () => true })
  assert.equal(created, 0)
})

test('leer el tema del storage, del proyecto o de la prop no toca Audio', () => {
  const g = globalThis as unknown as { Audio?: unknown }
  const original = g.Audio
  let constructed = 0
  g.Audio = class { constructor() { constructed++ } }
  try {
    const data = new Map<string, string>([[STORAGE_KEYS.theme, 'stranger-things']])
    setStorageBackend({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) }, removeItem: (k) => { data.delete(k) } })
    assert.equal(resolveInitialTheme(undefined), 'stranger-things')
    assert.equal(resolveInitialTheme('stranger-things'), 'stranger-things')
    assert.equal(normalizeTheme('stranger-things'), 'stranger-things')
    assert.equal(parseTheme('stranger-things'), 'stranger-things')
    assert.equal(constructed, 0)
  } finally {
    if (original === undefined) delete g.Audio
    else g.Audio = original
  }
})

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full))
    else if (/\.(ts|tsx)$/.test(name)) out.push(full)
  }
  return out
}

test('solo el selector dispara el sonido: ni el proveedor, ni el storage, ni el montaje lo llaman', () => {
  const src = join(PKG_ROOT, 'src')
  const users = sourceFiles(src).filter((f) => /useThemeSound|themeSound/.test(readFileSync(f, 'utf8')))
    .map((f) => f.slice(src.length + 1).replace(/\\/g, '/')).sort()
  assert.deepEqual(users, ['hooks/useThemeSound.ts', 'lib/themeSound.ts', 'organisms/ThemePicker.tsx'])
  const picker = readFileSync(join(src, 'organisms', 'ThemePicker.tsx'), 'utf8')
  // Toda eleccion (clic, toque, Enter, espacio y flechas) pasa por `choose`: el selector no llama a `onChange` por otro camino
  assert.equal((picker.match(/onChange\(/g) ?? []).length, 1)
  assert.ok(picker.includes('playThemeSound(value, theme)'))
  assert.ok(picker.includes("choose(THEME_IDS[next], 'preview')") && picker.includes('onSelect={() => choose(id)}'))
})

test('el Audio se crea solo al sonar y nunca se agrega al DOM', () => {
  const src = join(PKG_ROOT, 'src')
  const withAudio = sourceFiles(src).filter((f) => /new Audio\(/.test(readFileSync(f, 'utf8')))
    .map((f) => f.slice(src.length + 1).replace(/\\/g, '/')).sort()
  assert.deepEqual(withAudio, ['hooks/useThemeSound.ts', 'lib/chatAlert.ts'])
  const hook = readFileSync(join(src, 'hooks', 'useThemeSound.ts'), 'utf8')
  assert.ok(hook.includes("createAudio: () => (typeof Audio === 'undefined' ? null : new Audio(themeSoundUrl))"))
  assert.equal(/useEffect|preload|appendChild|document\./.test(hook), false, 'sin precarga, sin efectos y sin DOM')
})

test('el mp3 viaja dentro del paquete como dataurl, igual que el wav, y el servidor de aislamiento conoce su MIME', () => {
  const tsup = readFileSync(join(PKG_ROOT, 'tsup.config.ts'), 'utf8')
  assert.ok(tsup.includes("'.wav': 'dataurl'") && tsup.includes("'.mp3': 'dataurl'"))
  assert.ok(statSync(join(PKG_ROOT, 'src', 'assets', 'st_c1.mp3')).size > 10_000)
  assert.ok(readFileSync(join(PKG_ROOT, 'scripts', 'isolation-run.mjs'), 'utf8').includes("'.mp3': 'audio/mpeg'"))
  const hook = readFileSync(join(PKG_ROOT, 'src', 'hooks', 'useThemeSound.ts'), 'utf8')
  assert.ok(hook.includes("from '../assets/st_c1.mp3'") && hook.includes('isEnabled: isChatSoundEnabled'))
})

test('ningun archivo del sonido lleva em dash', () => {
  const files = [join('src', 'lib', 'themeSound.ts'), join('src', 'hooks', 'useThemeSound.ts'), join('tests', 'themeSound.test.mts')]
  for (const f of files) assert.equal(readFileSync(join(PKG_ROOT, f), 'utf8').includes(String.fromCharCode(0x2014)), false, f)
})
