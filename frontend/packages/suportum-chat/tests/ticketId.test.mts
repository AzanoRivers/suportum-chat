// Pruebas del id corto de ticket.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shortTicketId } from '../src/lib/ticketId.ts'

test('toma los primeros 8 caracteres en mayusculas', () => {
  assert.equal(shortTicketId('3f2a9c1e-7b44-4d0a-9e11-0c5d8a6b2f77'), '3F2A9C1E')
})

test('un id corto o vacio no falla', () => {
  assert.equal(shortTicketId('ab12'), 'AB12')
  assert.equal(shortTicketId(''), '')
})
