// Pruebas de lib/domScope.ts con objetos simulados que imitan un arbol con shadow DOM (host, shadow root, nodos internos).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activeElementOf, eventPath, getScopeRoot, isEventFromScope, isInsideWidget, pathFindMatch, pathIncludes,
  isEditableElement, pageActiveElementOf, rootNodeOf, selectionTextOf,
} from '../src/lib/domScope.ts'

interface Mock {
  name: string
  parentNode: Mock | null
  host?: Mock
  classes: string[]
  attrs: Record<string, string>
  activeElement?: Mock | null
  shadowRoot?: Mock | null
  root?: Mock
  matches?: (selector: string) => boolean
  getRootNode?: () => Mock
}

function mk(name: string, parent: Mock | null, opts: { classes?: string[]; attrs?: Record<string, string> } = {}): Mock {
  const node: Mock = { name, parentNode: parent, classes: opts.classes ?? [], attrs: opts.attrs ?? {} }
  node.matches = (sel: string) => {
    if (sel.startsWith('.')) return node.classes.includes(sel.slice(1))
    const m = /^\[([\w-]+)\]$/.exec(sel)
    if (m) return m[1] in node.attrs
    return false
  }
  return node
}

// document > body > host (con shadowRoot) ; shadowRoot > rootEl(.suportum-root) > menu > item
function buildTree() {
  const doc = mk('document', null)
  const body = mk('body', doc)
  const host = mk('host', body)
  const shadow = mk('shadow', null)
  delete shadow.matches // un ShadowRoot no tiene matches
  shadow.host = host
  host.shadowRoot = shadow
  const rootEl = mk('root', shadow, { classes: ['suportum-root'] })
  const menu = mk('menu', rootEl)
  const item = mk('item', menu, { attrs: { 'data-msg-id': '1' } })
  const outside = mk('outside', body)
  doc.activeElement = host
  shadow.activeElement = item
  const setRoot = (n: Mock, r: Mock) => { n.getRootNode = () => r }
  for (const n of [rootEl, menu, item]) setRoot(n, shadow)
  for (const n of [host, body, outside]) setRoot(n, doc)
  return { doc, body, host, shadow, rootEl, menu, item, outside }
}

test('eventPath usa composedPath cuando existe', () => {
  const { item, menu } = buildTree()
  const path = eventPath({ target: item, composedPath: () => [item, menu] })
  assert.deepEqual(path, [item, menu])
})

test('eventPath sin composedPath recorre parentNode y cruza el shadow root por host', () => {
  const { item, menu, rootEl, shadow, host, body, doc } = buildTree()
  const path = eventPath({ target: item })
  assert.deepEqual(path, [item, menu, rootEl, shadow, host, body, doc])
})

test('eventPath con composedPath vacio o que falla cae al recorrido manual', () => {
  const { item, menu } = buildTree()
  assert.equal(eventPath({ target: item, composedPath: () => [] })[1], menu)
  assert.equal(eventPath({ target: item, composedPath: () => null as never })[1], menu)
  assert.equal(eventPath({ target: item, composedPath: () => { throw new Error('boom') } })[1], menu)
})

test('eventPath sin target devuelve vacio', () => {
  assert.deepEqual(eventPath({}), [])
})

test('clic dentro: el path incluye el nodo; clic fuera: no', () => {
  const { item, menu, outside } = buildTree()
  assert.equal(pathIncludes(eventPath({ target: item }), menu), true)
  assert.equal(pathIncludes(eventPath({ target: outside }), menu), false)
  assert.equal(pathIncludes(eventPath({ target: item }), null), false)
})

test('dentro de shadow, target retargeteado al host: composedPath igual detecta el clic interno', () => {
  const { item, menu, rootEl, shadow, host, body, doc } = buildTree()
  const e = { target: host, composedPath: () => [item, menu, rootEl, shadow, host, body, doc] }
  assert.equal(pathIncludes(eventPath(e), menu), true)
  // con solo el target retargeteado (sin composedPath) el menu NO se vera: justo el bug que corrige composedPath
  assert.equal(pathIncludes(eventPath({ target: host }), menu), false)
})

test('pathFindMatch devuelve el primer elemento que cumple el selector y tolera nodos sin matches', () => {
  const { item, menu, rootEl, shadow, host, body, doc } = buildTree()
  const path = eventPath({ target: item })
  assert.equal(pathFindMatch(path, '[data-msg-id]'), item)
  assert.equal(pathFindMatch(path, '.suportum-root'), rootEl)
  assert.equal(pathFindMatch(path, '[data-nope]'), null)
  assert.equal(pathFindMatch([shadow, doc, window0(), menu], '[data-msg-id]'), null)
  void host; void body
})

function window0() { return { name: 'window' } }

test('pathFindMatch ignora un matches que lanza', () => {
  const bad = { matches: () => { throw new Error('bad') } }
  assert.equal(pathFindMatch([bad], 'x'), null)
})

test('isInsideWidget y isEventFromScope', () => {
  const { item, rootEl, outside } = buildTree()
  assert.equal(isInsideWidget(eventPath({ target: item }), rootEl), true)
  assert.equal(isInsideWidget(eventPath({ target: outside }), rootEl), false)
  assert.equal(isEventFromScope({ target: item }, rootEl), true)
  assert.equal(isEventFromScope({ target: outside }, rootEl), false)
  assert.equal(isEventFromScope({ target: outside }, null), true)
})

test('getScopeRoot encuentra .suportum-root y cruza el shadow root', () => {
  const { item, menu, rootEl, host, outside } = buildTree()
  assert.equal(getScopeRoot(item), rootEl)
  assert.equal(getScopeRoot(menu), rootEl)
  assert.equal(getScopeRoot(rootEl), rootEl)
  assert.equal(getScopeRoot(host), null)
  assert.equal(getScopeRoot(outside), null)
  assert.equal(getScopeRoot(null), null)
})

test('getScopeRoot cruza hosts anidados hasta la raiz mas cercana', () => {
  const { host, rootEl } = buildTree()
  // el widget dentro de otro widget: gana la raiz mas cercana
  const innerRoot = mk('inner', host, { classes: ['suportum-root'] })
  assert.equal(getScopeRoot(innerRoot), innerRoot)
  assert.notEqual(getScopeRoot(innerRoot), rootEl)
})

test('activeElementOf con root normal (document)', () => {
  const { doc, outside } = buildTree()
  const field = mk('field', outside)
  field.getRootNode = () => doc
  doc.activeElement = field
  assert.equal(activeElementOf(outside), field)
})

test('activeElementOf con root tipo shadow lee el activeElement del shadow, no el host', () => {
  const { item, shadow, doc, host } = buildTree()
  assert.equal(doc.activeElement, host)
  assert.equal(activeElementOf(item), shadow.activeElement)
})

test('activeElementOf desciende por shadow roots anidados', () => {
  const { doc, host } = buildTree()
  const innerHost = mk('innerHost', null)
  const innerShadow = mk('innerShadow', null)
  const deepField = mk('deep', innerShadow)
  innerShadow.activeElement = deepField
  innerHost.shadowRoot = innerShadow
  const outerShadow = host.shadowRoot as Mock
  outerShadow.activeElement = innerHost
  const probe = mk('probe', outerShadow)
  probe.getRootNode = () => outerShadow
  assert.equal(activeElementOf(probe), deepField)
  void doc
})

test('activeElementOf con nodo sin getRootNode devuelve el de document si existe, o null', () => {
  const prev = (globalThis as { document?: unknown }).document
  ;(globalThis as { document?: unknown }).document = { activeElement: { name: 'docActive' } }
  try {
    assert.deepEqual(activeElementOf(null), { name: 'docActive' })
    assert.deepEqual(activeElementOf({}), { name: 'docActive' })
  } finally {
    ;(globalThis as { document?: unknown }).document = prev
  }
  assert.equal(activeElementOf(null), null)
})

test('rootNodeOf devuelve el root o null', () => {
  const { item, shadow } = buildTree()
  assert.equal(rootNodeOf(item), shadow)
  assert.equal(rootNodeOf({}), null)
  assert.equal(rootNodeOf(null), null)
})

test('selectionTextOf usa root.getSelection si existe', () => {
  const root = { getSelection: () => ({ toString: () => 'hola' }) }
  assert.equal(selectionTextOf(root), 'hola')
})

test('selectionTextOf cae a window.getSelection cuando el root no la tiene o viene vacia', () => {
  const g = globalThis as { window?: unknown }
  const prev = g.window
  g.window = { getSelection: () => ({ toString: () => 'ventana' }) }
  try {
    assert.equal(selectionTextOf({}), 'ventana')
    assert.equal(selectionTextOf(null), 'ventana')
    assert.equal(selectionTextOf({ getSelection: () => ({ toString: () => '' }) }), 'ventana')
    assert.equal(selectionTextOf({ getSelection: () => null }), 'ventana')
  } finally {
    g.window = prev
  }
})

test('selectionTextOf devuelve vacio sin ninguna fuente y tolera getSelection que lanza', () => {
  const g = globalThis as { window?: unknown }
  const prev = g.window
  g.window = undefined
  try {
    assert.equal(selectionTextOf(null), '')
    assert.equal(selectionTextOf({ getSelection: () => { throw new Error('boom') } }), '')
  } finally {
    g.window = prev
  }
})

test('isEditableElement: INPUT, TEXTAREA y contenteditable cuentan; SELECT, botones y valores no validos no', () => {
  assert.equal(isEditableElement({ tagName: 'INPUT' }), true)
  assert.equal(isEditableElement({ tagName: 'TEXTAREA' }), true)
  assert.equal(isEditableElement({ tagName: 'DIV', isContentEditable: true }), true)
  assert.equal(isEditableElement({ tagName: 'SELECT' }), false)
  assert.equal(isEditableElement({ tagName: 'BUTTON' }), false)
  assert.equal(isEditableElement(null), false)
  assert.equal(isEditableElement('INPUT'), false)
})

test('pageActiveElementOf: el foco de la PAGINA, nunca el host del propio widget', () => {
  const pageInput = { tagName: 'INPUT' }
  const host = { tagName: 'SUPORTUM-CHAT-HOST' }
  const shadowRoot = { host }
  const inner = { ownerDocument: { activeElement: pageInput as unknown }, getRootNode: () => shadowRoot }
  assert.equal(pageActiveElementOf(inner), pageInput)
  // Foco dentro del widget: document.activeElement es el host, no es un campo de la pagina.
  inner.ownerDocument.activeElement = host
  assert.equal(pageActiveElementOf(inner), null)
  inner.ownerDocument.activeElement = null
  assert.equal(pageActiveElementOf(inner), null)
})
