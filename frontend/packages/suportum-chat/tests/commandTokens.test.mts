// Pruebas del tokenizador de comandos "/" (colores del campo de texto). Se ejecutan con `pnpm test` (ejecutor nativo de
// Node, sin dependencias). El tokenizador copia las reglas con las que el servidor interpreta el comando
// (backend/app/core/chat_commands.py): si no coinciden, el color mentiria.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tokenizeCommandInput, type CommandArg } from '../src/lib/commandTokens.ts'

const MESSAGE: CommandArg = { kind: 'message', labelKey: 'm', rest: true }
const USER: CommandArg = { kind: 'target', labelKey: 'u' }
const commands = [
  { name: 'test', args: [MESSAGE] },
  {
    name: 'testnotify',
    args: [
      { kind: 'time', labelKey: 's', numeric: 'required', max: 300 } as CommandArg,
      { ...MESSAGE, needsText: true } as CommandArg,
    ],
  },
  { name: 'changestatus', args: [{ kind: 'choice', labelKey: 'c' } as CommandArg] },
  {
    name: 'ban',
    args: [
      USER,
      { kind: 'time', labelKey: 'd', numeric: 'optional' } as CommandArg,
      { kind: 'reason', labelKey: 'r', rest: true } as CommandArg,
    ],
  },
  { name: 'unban', args: [USER] },
]

function show(value: string): string[] | null {
  const tokens = tokenizeCommandInput(value, commands)
  return tokens === null ? null : tokens.map((t) => `${t.kind}:${t.text}`)
}

test('/ban sin dias es permanente: todo despues del usuario es el motivo', () => {
  assert.deepEqual(show('/ban ana spam repetido'), ['command:/ban', 'plain: ', 'target:ana', 'plain: ', 'reason:spam repetido'])
})

test('/ban con dias: el entero son los dias y el resto el motivo', () => {
  assert.deepEqual(show('/ban ana 7 spam repetido'), [
    'command:/ban', 'plain: ', 'target:ana', 'plain: ', 'time:7', 'plain: ', 'reason:spam repetido',
  ])
  assert.deepEqual(show('/ban ana 7'), ['command:/ban', 'plain: ', 'target:ana', 'plain: ', 'time:7'])
})

test('/ban a medias: solo se pinta lo escrito', () => {
  assert.deepEqual(show('/ban ana'), ['command:/ban', 'plain: ', 'target:ana'])
  assert.deepEqual(show('/ban'), ['command:/ban'])
})

test('/ban: lo que no es un entero va al motivo (igual que el servidor)', () => {
  assert.deepEqual(show('/ban ana siete'), ['command:/ban', 'plain: ', 'target:ana', 'plain: ', 'reason:siete'])
})

test('espacios dobles y finales se conservan dentro del motivo', () => {
  assert.deepEqual(show('/ban ana 3  insulta   a otros '), [
    'command:/ban', 'plain: ', 'target:ana', 'plain: ', 'time:3', 'plain:  ', 'reason:insulta   a otros ',
  ])
})

test('el nombre del comando no distingue mayusculas y se aceptan espacios iniciales', () => {
  assert.deepEqual(show('/BAN Ana 2 x'), ['command:/BAN', 'plain: ', 'target:Ana', 'plain: ', 'time:2', 'plain: ', 'reason:x'])
  assert.deepEqual(show('  /unban ana'), ['plain:  ', 'command:/unban', 'plain: ', 'target:ana'])
})

test('texto que sobra despues del ultimo argumento queda sin color', () => {
  assert.deepEqual(show('/unban ana bob'), ['command:/unban', 'plain: ', 'target:ana', 'plain: ', 'plain:bob'])
})

test('/test y /testnotify: el mensaje es texto normal y los segundos son un plazo', () => {
  assert.deepEqual(show('/test hola   mundo'), ['command:/test', 'plain: ', 'message:hola   mundo'])
  assert.deepEqual(show('/testnotify 15 hola mundo'), ['command:/testnotify', 'plain: ', 'time:15', 'plain: ', 'message:hola mundo'])
})

test('/testnotify sin numero lo envia el servidor como texto: no se pinta nada', () => {
  assert.equal(show('/testnotify hola mundo'), null)
})

test('/testnotify: el servidor solo lo toma como comando con 0 a 300 segundos y con texto', () => {
  // Fuera de rango o sin texto el servidor envia lo escrito como mensaje normal: no se pinta nada
  assert.equal(show('/testnotify 999 hola'), null)
  assert.equal(show('/testnotify 301 hola'), null)
  assert.equal(show('/testnotify 5'), null)
  assert.equal(show('/testnotify 5   '), null)
  // En el limite si
  assert.deepEqual(show('/testnotify 300 hola'), ['command:/testnotify', 'plain: ', 'time:300', 'plain: ', 'message:hola'])
  assert.deepEqual(show('/testnotify 0 hola'), ['command:/testnotify', 'plain: ', 'time:0', 'plain: ', 'message:hola'])
  // El comando a secas se sigue pintando (la interfaz no deja enviarlo sin texto)
  assert.deepEqual(show('/testnotify'), ['command:/testnotify'])
  assert.deepEqual(show('/testnotify '), ['command:/testnotify', 'plain: '])
})

test('el motivo de /ban no exige texto: sin motivo el servidor SI lo trata como comando y avisa', () => {
  assert.deepEqual(show('/ban ana 7'), ['command:/ban', 'plain: ', 'target:ana', 'plain: ', 'time:7'])
})

test('/changestatus pinta el valor de la lista', () => {
  assert.deepEqual(show('/changestatus priority'), ['command:/changestatus', 'plain: ', 'choice:priority'])
})

test('lo que no es un comando que esa persona pueda ejecutar no se pinta', () => {
  assert.equal(show('/nope hola'), null)
  assert.equal(show('hola /ban ana x'), null)
  assert.equal(show('/ ban ana'), null)
  assert.equal(show(''), null)
  assert.equal(show('/'), null)
  // Un comando que no esta en la lista de esa persona (p. ej. un cliente)
  assert.equal(tokenizeCommandInput('/ban ana x', [commands[0]]), null)
})

test('los trozos unidos reconstruyen el texto exacto (la capa de colores no puede desalinearse del cursor)', () => {
  const samples = [
    '/ban ana 7 spam',
    '  /ban  ana   7   spam  ',
    '/ban ana\n7 motivo\nlinea dos',
    '/test\thola\nmundo',
    '/ban',
    '/unban ana ',
    '/ban ana 9999999 😀 emoji',
    '/testnotify 3 a\n\n',
  ]
  for (const value of samples) {
    const tokens = tokenizeCommandInput(value, commands)
    assert.notEqual(tokens, null, JSON.stringify(value))
    assert.equal(tokens!.map((t) => t.text).join(''), value, JSON.stringify(value))
  }
})
