// Reglas de a donde va el punto de aviso segun la sala (icono de General, Usuarios o Soporte).
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { useNotificationStore } from '../src/store/notificationStore.ts'

const store = () => useNotificationStore.getState()
beforeEach(() => store().reset())

test('general marca solo el icono de General', () => {
  store().addUnread('general')
  assert.deepEqual([store().generalIconDot, store().usersIconDot, store().supportIconDot], [true, false, false])
})

test('un chat directo marca el icono de Usuarios, desde donde se abre, y no el de Soporte', () => {
  store().addUnread('direct:a:b')
  assert.deepEqual([store().usersIconDot, store().supportIconDot], [true, false])
})

test('un ticket marca el icono de Soporte', () => {
  store().addUnread('ticket:t1')
  assert.deepEqual([store().supportIconDot, store().usersIconDot], [true, false])
})

test('con Usuarios abierto el icono no se repite y abrirlo quita el punto', () => {
  store().setUsersOpen(true)
  store().addUnread('direct:a:b')
  assert.equal(store().usersIconDot, false)
  assert.equal(store().unreadRooms['direct:a:b'], true)
  store().setUsersOpen(false)
  store().addUnread('direct:a:c')
  assert.equal(store().usersIconDot, true)
  store().setUsersOpen(true)
  assert.equal(store().usersIconDot, false)
})

test('leer la sala quita su aviso', () => {
  store().addUnread('direct:a:b')
  store().markRead('direct:a:b')
  assert.equal(store().unreadRooms['direct:a:b'], undefined)
})

// --- aviso de General con el widget oculto ---

test('notifyIncoming: con otra sala a la vista (o ninguna) cuenta y deja el punto de General', () => {
  store().setActiveRoom('ticket:t1')
  assert.equal(store().notifyIncoming('general'), true)
  assert.equal(store().generalIconDot, true)
  store().reset()
  assert.equal(store().notifyIncoming('general'), true)
  assert.equal(store().generalIconDot, true)
})

test('notifyIncoming: la sala que se esta viendo no cuenta', () => {
  store().setActiveRoom('general')
  assert.equal(store().notifyIncoming('general'), false)
  assert.equal(store().generalIconDot, false)
})

test('General visto y widget minimizado o cerrado: soltar la sala activa antes de ocultar deja el punto', () => {
  store().setActiveRoom('general')
  // El widget empieza a minimizarse: la sala deja de contar como vista aunque React aun no desmonte el chat.
  store().setActiveRoom(null)
  assert.equal(store().notifyIncoming('general'), true)
  assert.equal(store().generalIconDot, true)
  // El punto sigue ahi al restaurar (el launcher lo lee del store) hasta abrir General.
  assert.equal(store().unreadRooms.general, true)
  store().setActiveRoom('general')
  store().markRead('general')
  assert.equal(store().generalIconDot, false)
})
