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
