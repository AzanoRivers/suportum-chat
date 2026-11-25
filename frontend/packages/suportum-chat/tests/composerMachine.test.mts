// Pruebas de la maquina del compositor (lib/machines/composerMachine.ts): modo, tooltip, colores y envio por rol y sala.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  composerMachine, composerReduce, composerView, createComposerState, getAvailableCommands, isAssignAvailable,
  sendBlock, sendButtonDisabled,
  type AssigneeEnv, type ComposerEvent, type ComposerMode, type ComposerState,
} from '../src/lib/machines/composerMachine.ts'
import { type Assignee } from '../src/lib/assignees.ts'

const TICKET = 'ticket:t1'
const DIRECT = 'direct:a1:b2'
const GENERAL = 'general'

const mk = (id: string, username: string, role: Assignee['role'] = 'agent'): Assignee => ({ id, username, role })
const READY: AssigneeEnv = { status: 'ready', list: [mk('1', 'root', 'admin'), mk('2', 'ana'), mk('3', 'anabel'), mk('4', 'zoe')] }
const LOADING: AssigneeEnv = { status: 'loading', list: [] }

function start(role: string | null, room: string, assignees: AssigneeEnv | null = null): ComposerState {
  return createComposerState(getAvailableCommands(role, room), assignees)
}
const type = (state: ComposerState, value: string): ComposerState => composerReduce(state, { type: 'text_changed', value })
const modeOf = (role: string | null, room: string, text: string, env?: AssigneeEnv | null): ComposerMode =>
  type(start(role, room, env === undefined ? (role === 'admin' && room === TICKET ? READY : null) : env), text).mode

// --- comandos disponibles ---

test('getAvailableCommands: matriz rol x tipo de sala (general, ticket, direct)', () => {
  const names = (role: string | null, room: string) => getAvailableCommands(role, room).map((c) => c.name)
  const TEST = ['test', 'testadmin', 'testnotify', 'testnotifyadmin']
  // client y sin rol: ningun comando en ninguna sala
  for (const room of [GENERAL, TICKET, DIRECT]) {
    assert.deepEqual(names('client', room), [], `client ${room}`)
    assert.deepEqual(names(null, room), [], `sin rol ${room}`)
  }
  // agent: solo /close y /reopen, y solo en directos
  assert.deepEqual(names('agent', GENERAL), [])
  assert.deepEqual(names('agent', TICKET), [])
  assert.deepEqual(names('agent', DIRECT), ['close', 'reopen'])
  // admin
  assert.deepEqual(names('admin', GENERAL), [...TEST, 'ban', 'unban'])
  assert.deepEqual(names('admin', TICKET), [...TEST, 'changestatus', 'assign', 'ban', 'unban'])
  assert.deepEqual(names('admin', DIRECT), [...TEST, 'ban', 'unban', 'close', 'reopen'])
  assert.equal(isAssignAvailable(getAvailableCommands('admin', TICKET)), true)
  assert.equal(isAssignAvailable(getAvailableCommands('admin', GENERAL)), false)
  assert.equal(isAssignAvailable(getAvailableCommands('admin', DIRECT)), false)
})

test('/changestatus y /assign nunca aparecen en directos; /close y /reopen nunca fuera de ellos', () => {
  for (const role of ['admin', 'agent', 'client', null]) {
    const direct = getAvailableCommands(role, DIRECT).map((c) => c.name)
    assert.ok(!direct.includes('changestatus') && !direct.includes('assign'), `${role}`)
    for (const room of [GENERAL, TICKET, undefined]) {
      const other = getAvailableCommands(role, room).map((c) => c.name)
      assert.ok(!other.includes('close') && !other.includes('reopen'), `${role} ${room}`)
    }
  }
})

test('/close y /reopen: sin argumentos, completos y listos al escribirlos', () => {
  for (const role of ['admin', 'agent']) {
    for (const text of ['/close', '/reopen', '/close ', '/reopen ']) {
      const s = type(start(role, DIRECT), text)
      assert.equal(s.mode, 'ready', `${role} ${text}`)
      assert.equal(composerView(s).tooltip, 'none', `${role} ${text}`)
      assert.equal(sendBlock(s, false), null, `${role} ${text}`)
    }
    // mientras se teclea el nombre, sigue la lista de comandos
    const typing = type(start(role, DIRECT), '/clo')
    assert.equal(typing.mode, 'command_name')
    assert.deepEqual(composerView(typing).commandMatches.map((c) => c.name), ['close'])
  }
  // un client o un agent fuera de un directo lo envia como texto
  assert.equal(modeOf('client', DIRECT, '/close'), 'idle')
  assert.equal(modeOf('agent', GENERAL, '/close'), 'idle')
  // el admin en un ticket tiene otros comandos: "/reopen" es un nombre sin coincidencias (como "/zzz"), sin sugerencias
  assert.equal(modeOf('admin', TICKET, '/reopen'), 'command_name')
  assert.equal(composerView(type(start('admin', TICKET), '/reopen')).tooltip, 'none')
  assert.equal(modeOf('admin', TICKET, '/reopen now'), 'idle')
  // los comandos con argumentos a secas siguen sin poder enviarse
  assert.equal(sendBlock(type(start('admin', DIRECT), '/ban'), false), 'bare_command')
})

test('/ban y /unban en un directo sugieren el username de la otra persona', () => {
  const withPeer = (text: string, room = DIRECT, peer: string | null = 'Ana') => {
    const s0 = createComposerState(getAvailableCommands('admin', room), null, room, '', peer)
    return composerView(composerReduce(s0, { type: 'text_changed', value: text }))
  }
  const v = withPeer('/ban ')
  assert.equal(v.tooltip, 'participant')
  assert.equal(v.participant?.username, 'Ana')
  assert.equal(v.participant?.command.name, 'ban')
  assert.equal(withPeer('/unban an').tooltip, 'participant')
  // ya completo, otro prefijo, sala distinta o sin peer: nada
  assert.equal(withPeer('/ban ana').tooltip, 'none')
  assert.equal(withPeer('/ban zoe').tooltip, 'none')
  assert.equal(withPeer('/ban ', GENERAL).tooltip, 'none')
  assert.equal(withPeer('/ban ', DIRECT, null).tooltip, 'none')
  assert.equal(withPeer('/ban ana 7 spam').tooltip, 'none')
  // /changestatus conserva sus valores propios y /test no sugiere persona
  assert.equal(withPeer('/test ').tooltip, 'none')
})

// --- secuencias de texto ---

test('hola: texto normal, sin tooltip ni colores', () => {
  const s = type(start('admin', TICKET, READY), 'hola')
  assert.equal(s.mode, 'idle')
  const v = composerView(s)
  assert.equal(v.tooltip, 'none')
  assert.equal(v.tokens, null)
})

test('"/": nombre de comando con la lista completa', () => {
  const s = type(start('admin', TICKET, READY), '/')
  assert.equal(s.mode, 'command_name')
  const v = composerView(s)
  assert.equal(v.tooltip, 'commands')
  assert.equal(v.commandMatches.length, 8)
})

test('"/as": filtra los comandos', () => {
  const s = type(start('admin', TICKET, READY), '/as')
  assert.equal(s.mode, 'command_name')
  assert.deepEqual(composerView(s).commandMatches.map((c) => c.name), ['assign'])
  const none = composerView(type(start('admin', TICKET, READY), '/zzz'))
  assert.equal(none.tooltip, 'none')
  assert.equal(none.mode, 'command_name')
})

test('"/assign ": tooltip de asignables (pide la lista)', () => {
  const v = composerView(type(start('admin', TICKET, READY), '/assign '))
  assert.equal(v.mode, 'assignee_pick')
  assert.equal(v.tooltip, 'assignees')
  assert.equal(v.assignRequest, true)
  assert.equal(v.assignQuery, '')
  assert.deepEqual(v.assignMatches.map((a) => a.username), ['root', 'ana', 'anabel', 'zoe'])
})

test('"/assign an": filtra por prefijo', () => {
  const v = composerView(type(start('admin', TICKET, READY), '/assign an'))
  assert.equal(v.mode, 'assignee_pick')
  assert.equal(v.tooltip, 'assignees')
  assert.deepEqual(v.assignMatches.map((a) => a.username), ['ana', 'anabel'])
  assert.equal(v.assignReady, true)
})

test('"/assign ana": nombre exacto con la lista lista, listo para enviar', () => {
  const s = type(start('admin', TICKET, READY), '/assign ana')
  assert.equal(s.mode, 'ready')
  const v = composerView(s)
  assert.equal(v.tooltip, 'none')
  assert.equal(v.assignRequest, false)
})

test('"/assign ana" con la lista cargando: sigue el tooltip y no bloquea el envio', () => {
  const s = type(start('admin', TICKET, LOADING), '/assign ana')
  assert.equal(s.mode, 'assignee_pick')
  const v = composerView(s)
  assert.equal(v.tooltip, 'assignees')
  assert.equal(v.assignReady, false)
  assert.equal(sendBlock(s, false), null)
})

test('"/assign ana" por rol y sala: solo el admin en un chat de Soporte', () => {
  assert.equal(modeOf('admin', TICKET, '/assign ana'), 'ready')
  assert.equal(modeOf('admin', GENERAL, '/assign ana'), 'idle')
  assert.equal(modeOf('admin', DIRECT, '/assign ana'), 'idle')
  assert.equal(modeOf('agent', TICKET, '/assign ana'), 'idle')
  assert.equal(modeOf('client', TICKET, '/assign ana'), 'idle')
  assert.equal(modeOf('client', GENERAL, '/'), 'idle')
})

test('"/ban ana 7 x": comando completo con colores; "/ban ana" le falta el motivo', () => {
  for (const room of [GENERAL, DIRECT, TICKET]) {
    const s = type(start('admin', room), '/ban ana 7 x')
    assert.equal(s.mode, 'ready', room)
    const kinds = composerView(s).tokens?.filter((tk) => tk.kind !== 'plain').map((tk) => tk.kind)
    assert.deepEqual(kinds, ['command', 'target', 'time', 'reason'], room)
    assert.equal(type(start('admin', room), '/ban ana spam').mode, 'ready', room)
    assert.equal(type(start('admin', room), '/ban ana').mode, 'command_args', room)
    assert.equal(type(start('admin', room), '/ban ana 7').mode, 'command_args', room)
  }
  assert.equal(type(start('agent', GENERAL), '/ban ana 7 x').mode, 'idle')
})

test('/changestatus: valores validos como tooltip y listo solo con uno valido', () => {
  const s = type(start('admin', TICKET, READY), '/changestatus pr')
  assert.equal(s.mode, 'command_args')
  const v = composerView(s)
  assert.equal(v.tooltip, 'choices')
  assert.deepEqual(v.choiceMatches, ['processing', 'priority'])
  const exact = type(start('admin', TICKET, READY), '/changestatus priority')
  assert.equal(exact.mode, 'ready')
  assert.equal(composerView(exact).tooltip, 'none')
  assert.equal(type(start('admin', TICKET, READY), '/changestatus foo').mode, 'command_args')
  assert.equal(modeOf('admin', GENERAL, '/changestatus priority'), 'idle')
})

test('comandos de mensaje: /test a secas esta a medias, con texto esta listo; diferido invalido es texto', () => {
  assert.equal(type(start('admin', GENERAL), '/test').mode, 'command_name')
  assert.equal(type(start('admin', GENERAL), '/test ').mode, 'command_args')
  assert.equal(type(start('admin', GENERAL), '/test hola').mode, 'ready')
  assert.equal(type(start('admin', GENERAL), '/testnotify 5 hola').mode, 'ready')
  assert.equal(type(start('admin', GENERAL), '/testnotify abc hola').mode, 'idle')
  assert.equal(type(start('admin', GENERAL), '/testnotify 5').mode, 'idle')
})

test('un comando desconocido o de otro rol es texto normal', () => {
  assert.equal(type(start('admin', GENERAL), '/nope x').mode, 'idle')
  assert.equal(type(start('client', GENERAL), '/test hola').mode, 'idle')
})

// --- eventos ---

test('seleccionar una sugerencia reemplaza el texto y recalcula el modo', () => {
  let s = type(start('admin', TICKET, READY), '/as')
  s = composerReduce(s, { type: 'suggestion_selected', value: '/assign ' })
  assert.equal(s.value, '/assign ')
  assert.equal(s.mode, 'assignee_pick')
  s = composerReduce(s, { type: 'suggestion_selected', value: '/assign ana' })
  assert.equal(s.mode, 'ready')
})

test('Escape cierra el tooltip y volver a escribir lo reabre', () => {
  let s = type(start('admin', TICKET, READY), '/assign ')
  assert.equal(composerView(s).tooltip, 'assignees')
  s = composerReduce(s, { type: 'tooltip_dismissed' })
  assert.equal(composerView(s).tooltip, 'none')
  assert.equal(composerView(s).assignRequest, false)
  assert.equal(s.mode, 'assignee_pick')
  s = type(s, '/assign a')
  assert.equal(composerView(s).tooltip, 'assignees')
})

test('imagen adjunta o emojis abiertos: sin tooltip; con imagen tambien sin colores', () => {
  let s = type(start('admin', TICKET, READY), '/')
  s = composerReduce(s, { type: 'emoji_toggled', open: true })
  assert.equal(composerView(s).tooltip, 'none')
  // con emojis abiertos los colores del comando se conservan (solo la imagen los apaga)
  assert.notEqual(composerView(composerReduce(type(start('admin', GENERAL), '/test hola'), { type: 'emoji_toggled', open: true })).tokens, null)
  s = composerReduce(s, { type: 'emoji_toggled', open: false })
  assert.equal(composerView(s).tooltip, 'commands')
  s = composerReduce(type(start('admin', GENERAL), '/test hola'), { type: 'attachment_changed', hasFile: true })
  assert.equal(composerView(s).tokens, null)
  assert.equal(composerView(s).tooltip, 'none')
})

test('text_appended agrega al final (emoji) sin reabrir un tooltip cerrado', () => {
  let s = type(start('admin', TICKET, READY), '/assign ')
  s = composerReduce(s, { type: 'tooltip_dismissed' })
  s = composerReduce(s, { type: 'text_appended', text: 'x' })
  assert.equal(s.value, '/assign x')
  assert.equal(s.dismissed, true)
})

test('la lista de asignables que llega despues recalcula el modo', () => {
  let s = type(start('admin', TICKET, LOADING), '/assign ana')
  assert.equal(s.mode, 'assignee_pick')
  s = composerReduce(s, { type: 'assignees_changed', assignees: READY })
  assert.equal(s.mode, 'ready')
})

test('send_result: aceptado limpia el texto, rechazado lo conserva', () => {
  const s = type(start('admin', GENERAL), '/test hola')
  const kept = composerReduce(s, { type: 'send_result', accepted: false })
  assert.equal(kept.value, '/test hola')
  assert.equal(kept.mode, 'ready')
  const cleared = composerReduce(s, { type: 'send_result', accepted: true })
  assert.equal(cleared.value, '')
  assert.equal(cleared.mode, 'idle')
})

test('cambiar de sala o de rol resetea el compositor', () => {
  let s = type(start('admin', TICKET, READY), '/assign an')
  s = composerReduce(s, { type: 'tooltip_dismissed' })
  s = composerReduce(s, { type: 'context_changed', commands: getAvailableCommands('admin', GENERAL) })
  assert.equal(s.value, '')
  assert.equal(s.mode, 'idle')
  assert.equal(s.dismissed, false)
  assert.equal(isAssignAvailable(s.commands), false)
  // ya en la sala general, /assign no es un comando
  assert.equal(type(s, '/assign ana').mode, 'idle')
  const toClient = composerReduce(type(s, '/test hola'), { type: 'context_changed', commands: getAvailableCommands('client', GENERAL) })
  assert.equal(toClient.mode, 'idle')
  assert.equal(type(toClient, '/test hola').mode, 'idle')
})

// --- envio ---

test('sendBlock: vacio, deshabilitado y comando a secas se bloquean', () => {
  const s = start('admin', GENERAL)
  assert.equal(sendBlock(type(s, ''), false), 'empty')
  assert.equal(sendBlock(type(s, '   '), false), 'empty')
  assert.equal(sendBlock(type(s, 'hola'), true), 'disabled')
  assert.equal(sendBlock(type(s, 'hola'), false), null)
  assert.equal(sendBlock(type(s, '/test'), false), 'bare_command')
  assert.equal(sendBlock(type(s, '/ban'), false), 'bare_command')
  assert.equal(sendBlock(type(s, '/test hola'), false), null)
  // un cliente no tiene comandos: "/test" es texto y se envia
  assert.equal(sendBlock(type(start('client', GENERAL), '/test'), false), null)
})

test('con imagen adjunta se envia aunque no haya texto o sea un comando a secas', () => {
  let s = type(start('admin', GENERAL), '/test')
  s = composerReduce(s, { type: 'attachment_changed', hasFile: true })
  assert.equal(sendBlock(s, false), null)
  assert.equal(sendBlock(createComposerState(), false), 'empty')
  assert.equal(sendBlock(composerReduce(createComposerState(), { type: 'attachment_changed', hasFile: true }), false), null)
})

test('sendButtonDisabled: apagado sin texto ni imagen o deshabilitado; un comando a secas no lo apaga', () => {
  const s = start('admin', GENERAL)
  assert.equal(sendButtonDisabled(type(s, ''), false), true)
  assert.equal(sendButtonDisabled(type(s, 'hola'), false), false)
  assert.equal(sendButtonDisabled(type(s, 'hola'), true), true)
  assert.equal(sendButtonDisabled(type(s, '/test'), false), false)
})

// --- la maquina como motor ---

test('la maquina del compositor es valida y todo evento lo acepta cualquier modo', () => {
  assert.deepEqual(composerMachine.validate(), [])
  const events: ComposerEvent['type'][] = [
    'text_changed', 'text_appended', 'suggestion_selected', 'assignees_changed',
    'send_result', 'context_changed', 'attachment_changed', 'emoji_toggled', 'tooltip_dismissed',
  ]
  assert.deepEqual([...composerMachine.events], events)
  for (const mode of composerMachine.stateNames) {
    const ctx = { value: '', commands: [], assignees: null }
    for (const e of events) assert.equal(composerMachine.can(mode, e, ctx).ok, true, `${mode} ${e}`)
  }
})
