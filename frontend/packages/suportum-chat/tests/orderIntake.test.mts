// Pruebas de las ordenes que llegan en vivo: funciones puras (lib/orderIntake), aviso "N ordenes nuevas" y filtro de origen
// del store de la vista, y el contador del icono de Ordenes en notificationStore.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { countSamePaymentId, countsForLauncher, formatBadgeCount, shouldNoteNewOrder } from '../src/lib/orderIntake.ts'
import { selectNewOrderCount, useNotificationStore } from '../src/store/notificationStore.ts'
import { useOrderViewStore } from '../src/store/orderViewStore.ts'

const view = () => useOrderViewStore.getState()
const notif = () => useNotificationStore.getState()
beforeEach(() => {
  view().reset()
  notif().reset()
})

test('shouldNoteNewOrder: solo el staff y solo si la vista no esta en lo mas nuevo arriba', () => {
  assert.equal(shouldNoteNewOrder({ staff: true, newestFirstPage: false }), true)
  assert.equal(shouldNoteNewOrder({ staff: true, newestFirstPage: true }), false)
  assert.equal(shouldNoteNewOrder({ staff: false, newestFirstPage: false }), false)
  assert.equal(shouldNoteNewOrder({ staff: false, newestFirstPage: true }), false)
})

test('countsForLauncher: app cerrada o fuera de la pagina 1, y nunca la orden propia', () => {
  const base = { orderClientId: 'u9', userId: 'u1' }
  assert.equal(countsForLauncher({ ...base, ordersOpen: false, page: 1 }), true)
  assert.equal(countsForLauncher({ ...base, ordersOpen: true, page: 1 }), false)
  assert.equal(countsForLauncher({ ...base, ordersOpen: true, page: 2 }), true)
  assert.equal(countsForLauncher({ ordersOpen: false, page: 1, orderClientId: 'u1', userId: 'u1' }), false)
  // Orden de invitado (sin cliente): cuenta.
  assert.equal(countsForLauncher({ ordersOpen: false, page: 1, orderClientId: null, userId: 'u1' }), true)
  assert.equal(countsForLauncher({ ordersOpen: false, page: 1, orderClientId: undefined, userId: null }), true)
})

test('formatBadgeCount: vacio, numero y 99+', () => {
  assert.equal(formatBadgeCount(0), '')
  assert.equal(formatBadgeCount(-1), '')
  assert.equal(formatBadgeCount(Number.NaN), '')
  assert.equal(formatBadgeCount(1), '1')
  assert.equal(formatBadgeCount(99), '99')
  assert.equal(formatBadgeCount(100), '99+')
  assert.equal(formatBadgeCount(3.9), '3')
})

test('vista: origen cambia a la pagina 1, y reset y resetFilters lo devuelven a todos', () => {
  assert.equal(view().source, 'all')
  view().setPage(3)
  const before = view().viewChange
  view().setSource('all')
  assert.equal(view().viewChange, before)
  view().setSource('api')
  assert.equal(view().source, 'api')
  assert.equal(view().page, 1)
  assert.equal(view().viewChange, before + 1)
  view().resetFilters()
  assert.equal(view().source, 'all')
  view().setSource('chat')
  view().reset()
  assert.equal(view().source, 'all')
})

test('vista: aviso de nuevas suma, ignora cantidades invalidas y se limpia al pulsarlo', () => {
  assert.equal(view().newNotice, 0)
  view().noteNewOrders(0)
  view().noteNewOrders(-2)
  view().noteNewOrders(Number.NaN)
  assert.equal(view().newNotice, 0)
  view().noteNewOrders(2)
  view().noteNewOrders(1)
  assert.equal(view().newNotice, 3)
  view().setPage(4)
  view().setSortField('amount')
  view().showNewOrders()
  assert.equal(view().newNotice, 0)
  assert.equal(view().page, 1)
  assert.equal(view().sortField, 'activity')
  assert.equal(view().sortDirection, 'desc')
})

test('vista: llegar a la pagina 1 limpia el aviso, otra pagina no, y reset lo descarta', () => {
  view().noteNewOrders(2)
  view().changePage(2)
  assert.equal(view().newNotice, 2)
  view().changePage(1)
  assert.equal(view().newNotice, 0)
  view().noteNewOrders(1)
  view().reset()
  assert.equal(view().newNotice, 0)
})

test('notificaciones: las ordenes nuevas cuentan por id, abrir la app limpia y cerrarla no', () => {
  assert.equal(selectNewOrderCount(notif()), 0)
  notif().addNewOrder('o1')
  notif().addNewOrder('o1')
  notif().addNewOrder('o2')
  assert.equal(selectNewOrderCount(notif()), 2)
  notif().setOrdersOpen(false)
  assert.equal(selectNewOrderCount(notif()), 2)
  notif().setOrdersOpen(true)
  assert.equal(selectNewOrderCount(notif()), 0)
  assert.equal(notif().ordersOpen, true)
})

test('notificaciones: las ordenes nuevas no tocan los puntos de Soporte ni General y reset las descarta', () => {
  notif().addNewOrder('o1')
  assert.deepEqual([notif().generalIconDot, notif().supportIconDot], [false, false])
  notif().reset()
  assert.equal(selectNewOrderCount(notif()), 0)
  assert.equal(notif().ordersOpen, false)
})

test('countSamePaymentId: cuenta otras ordenes con el mismo id de pago, por texto y sin usarlo como identidad', () => {
  const list = [
    { id: 'a', payment_id: 'pi_1' },
    { id: 'b', payment_id: ' PI_1 ' },
    { id: 'c', payment_id: 'pi_2' },
    { id: 'd', payment_id: null },
    { id: 'e' },
  ]
  assert.equal(countSamePaymentId(list, list[0]), 1)
  assert.equal(countSamePaymentId(list, list[2]), 0)
  assert.equal(countSamePaymentId(list, list[3]), 0)
  assert.equal(countSamePaymentId(list, list[4]), 0)
  assert.equal(countSamePaymentId(list, { id: 'z', payment_id: 'pi_1' }), 2)
})
