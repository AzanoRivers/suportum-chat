// Pruebas del reintento ante errores de red (lib/retry.ts). Usan plazos cortos (totalMs) para no esperar los 3 s reales;
// el reparto de tiempos es el mismo, solo a escala.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { retryOnNetworkError, RETRY_ATTEMPTS, RETRY_TOTAL_MS } from '../src/lib/retry.ts'

type Outcome = 'done' | 'network'
const isNetwork = (o: Outcome) => o === 'network'

test('el valor por defecto es 3 intentos en 3 segundos', () => {
  assert.equal(RETRY_ATTEMPTS, 3)
  assert.equal(RETRY_TOTAL_MS, 3000)
})

test('si todos fallan por red: 3 intentos repartidos en el plazo y el total se completa', async () => {
  const startedAt = Date.now()
  const at: number[] = []
  const result = await retryOnNetworkError<Outcome>(async () => { at.push(Date.now() - startedAt); return 'network' }, isNetwork, 3, 300)
  assert.equal(result, 'network')
  assert.equal(at.length, 3)
  // Intentos en ~0, 100 y 200 ms (margen amplio para no depender de la velocidad de la maquina)
  assert.ok(at[1] >= 80 && at[1] < 200, `segundo intento a ${at[1]} ms`)
  assert.ok(at[2] >= 180 && at[2] < 300, `tercer intento a ${at[2]} ms`)
  assert.ok(Date.now() - startedAt >= 290, 'espera hasta completar el plazo para que el loader se vea entero')
})

test('corta en cuanto uno responde: exito en el segundo intento', async () => {
  const startedAt = Date.now()
  let calls = 0
  const result = await retryOnNetworkError<Outcome>(async () => (++calls < 2 ? 'network' : 'done'), isNetwork, 3, 300)
  assert.equal(result, 'done')
  assert.equal(calls, 2)
  assert.ok(Date.now() - startedAt < 250)
})

test('una respuesta del servidor al primer intento no espera ni reintenta', async () => {
  const startedAt = Date.now()
  let calls = 0
  const result = await retryOnNetworkError<Outcome>(async () => { calls++; return 'done' }, isNetwork, 3, 300)
  assert.equal(result, 'done')
  assert.equal(calls, 1)
  assert.ok(Date.now() - startedAt < 80)
})

test('intentos lentos: nunca mas de 3 y no se acumulan esperas de mas', async () => {
  let calls = 0
  let busyMs = 0
  const startedAt = Date.now()
  await retryOnNetworkError<Outcome>(
    async () => {
      calls++
      const t0 = Date.now()
      await new Promise((resolve) => setTimeout(resolve, 200))
      busyMs += Date.now() - t0
      return 'network'
    },
    isNetwork, 3, 300,
  )
  assert.equal(calls, 3)
  // Cada intento tarda 200 ms (mas que su tramo de 100 ms): se encadenan sin esperas extra. Se mide la espera AJENA a los
  // intentos (total menos lo que tardo cada intento realmente): no depende de cuanto se retrasen los temporizadores con la
  // maquina cargada. Con esperas de mas seria de ~300 ms o mas; sin ellas es ~0.
  const waitedMs = Date.now() - startedAt - busyMs
  assert.ok(waitedMs < 250, `espera extra de ${waitedMs} ms entre intentos`)
})
