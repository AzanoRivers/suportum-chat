// Reglas de a donde va el punto de aviso segun la sala (icono de General o Soporte). Los directos los lleva el Buzon.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { useNotificationStore } from '../src/store/notificationStore.ts'

const store = () => useNotificationStore.getState()
beforeEach(() => store().reset())

test('general marca solo el icono de General', () => {
  store().addUnread('general')
  assert.deepEqual([store().generalIconDot, store().supportIconDot], [true, false])
})

test('un chat directo ya no alimenta los avisos en memoria: su no leido vive en el Buzon', () => {
  store().addUnread('direct:a:b')
  assert.deepEqual([store().generalIconDot, store().supportIconDot], [false, false])
  assert.equal(store().unreadRooms['direct:a:b'], undefined)
  assert.deepEqual(Object.keys(store()).filter((k) => k.toLowerCase().includes('users')), [])
})

test('un ticket marca el icono de Soporte', () => {
  store().addUnread('ticket:t1')
  assert.equal(store().supportIconDot, true)
})

test('con Soporte abierto el icono no se repite y abrirlo quita el punto', () => {
  store().setSupportOpen(true)
  store().addUnread('ticket:t1')
  assert.equal(store().supportIconDot, false)
  assert.equal(store().unreadRooms['ticket:t1'], true)
  store().setSupportOpen(false)
  store().addUnread('ticket:t2')
  assert.equal(store().supportIconDot, true)
  store().setSupportOpen(true)
  assert.equal(store().supportIconDot, false)
})

test('leer la sala quita su aviso', () => {
  store().addUnread('ticket:t1')
  store().markRead('ticket:t1')
  assert.equal(store().unreadRooms['ticket:t1'], undefined)
})

test('notifyIncoming con un directo: cuenta (suena y marca la barra) sin guardarlo, salvo que se este viendo', () => {
  assert.equal(store().notifyIncoming('direct:a:b'), true)
  assert.equal(store().unreadRooms['direct:a:b'], undefined)
  store().setActiveRoom('direct:a:b')
  assert.equal(store().notifyIncoming('direct:a:b'), false)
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
