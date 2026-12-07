// Titulo con ruta en Ajustes (f45): partes del titulo (funcion pura), publicacion y limpieza del subtitulo, y cableado de OsShell y
// SettingsHub (verificado sobre la fuente: los TSX no se importan en Node).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { buildWindowTitle } from '../src/lib/windowTitle.ts'
import { publishSubtitle } from '../src/hooks/useAppSubtitle.ts'

const src = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const EM_DASH = String.fromCharCode(0x2014)

test('inicio: titulo principal y proyecto, sin subtitulo', () => {
  assert.deepEqual(buildWindowTitle('Soporte', null, 'Acme'), { main: 'Soporte', sub: null, project: 'Acme' })
})

test('app sin subtitulo: igual que antes', () => {
  assert.deepEqual(buildWindowTitle('Ordenes', undefined, 'Acme'), { main: 'Ordenes', sub: null, project: 'Acme' })
})

test('Ajustes en cuadricula: sin subtitulo', () => {
  assert.deepEqual(buildWindowTitle('Ajustes', null, 'Acme'), { main: 'Ajustes', sub: null, project: 'Acme' })
})

test('Ajustes con pantalla: subtitulo con el nombre de la pantalla', () => {
  assert.deepEqual(buildWindowTitle('Ajustes', 'Roles', 'AzanoLocalTest'), { main: 'Ajustes', sub: 'Roles', project: 'AzanoLocalTest' })
})

test('sin nombre de proyecto: sin tramo de proyecto', () => {
  assert.deepEqual(buildWindowTitle('Ajustes', 'Roles', null), { main: 'Ajustes', sub: 'Roles', project: null })
  assert.deepEqual(buildWindowTitle('Ajustes', 'Roles', ''), { main: 'Ajustes', sub: 'Roles', project: null })
})

test('subtitulo nulo, vacio o en blanco cuenta como sin subtitulo', () => {
  for (const sub of [null, undefined, '', '   ']) {
    assert.equal(buildWindowTitle('Ajustes', sub, 'Acme').sub, null)
  }
})

test('el subtitulo y el proyecto se recortan de espacios', () => {
  const parts = buildWindowTitle('Ajustes', '  Roles ', ' Acme ')
  assert.equal(parts.sub, 'Roles')
  assert.equal(parts.project, 'Acme')
})

test('publishSubtitle publica y limpia al desmontar o al volver', () => {
  const calls: Array<string | null> = []
  const record = (text: string | null): void => { calls.push(text) }
  const cleanup = publishSubtitle(record, 'Roles')
  assert.deepEqual(calls, ['Roles'])
  cleanup()
  assert.deepEqual(calls, ['Roles', null])
  const back = publishSubtitle(record, null)
  back()
  assert.deepEqual(calls, ['Roles', null, null, null])
})

test('publishSubtitle sin setter (app fuera del escritorio) no hace nada ni lanza', () => {
  const cleanup = publishSubtitle(undefined, 'Roles')
  assert.doesNotThrow(() => cleanup())
})

test('useAppSubtitle publica en un efecto con limpieza', () => {
  const hook = src('hooks/useAppSubtitle.ts')
  assert.match(hook, /useEffect\(\(\) => publishSubtitle\(setSubtitle, subtitle\), \[setSubtitle, subtitle\]\)/)
})

test('OsShell limpia el subtitulo en goHome, openApp y handleDisconnect y lo pasa a la app', () => {
  const shell = src('templates/OsShell.tsx')
  const block = (name: string) => {
    const start = shell.indexOf(`const ${name} = useCallback(`)
    assert.ok(start >= 0, name)
    const next = shell.indexOf('useCallback(', start + 30)
    return shell.slice(start, next === -1 ? undefined : next)
  }
  for (const name of ['goHome', 'openApp', 'handleDisconnect']) {
    assert.match(block(name), /setSubtitleState\(null\)/, name)
  }
  assert.match(shell, /setSubtitle,\s*\}\)/)
  assert.match(shell, /buildWindowTitle\(/)
  assert.match(shell, /os-title__sub/)
})

test('SettingsHub publica la etiqueta de la pantalla abierta y null en la cuadricula', () => {
  const hub = src('organisms/SettingsHub.tsx')
  assert.match(hub, /useAppSubtitle\(setSubtitle, current \? t\(`settings\.screens\.\$\{current\}`\) : null\)/)
})

test('las tres vistas pasan setSubtitle a Ajustes', () => {
  for (const view of ['AdminView', 'AgentView', 'ClientView']) {
    assert.match(src(`templates/${view}.tsx`), /setSubtitle=\{setSubtitle\}/, view)
  }
})

test('sin em dash en los archivos de f45', () => {
  for (const file of ['lib/windowTitle.ts', 'hooks/useAppSubtitle.ts', 'templates/OsShell.tsx', 'organisms/SettingsHub.tsx', 'styles/templates/os-shell.css']) {
    assert.ok(!src(file).includes(EM_DASH), file)
  }
})
