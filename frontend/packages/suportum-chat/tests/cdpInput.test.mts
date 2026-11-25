// scripts/cdp-input.mjs (feature 19, ronda de revision): decodificador de pixeles PNG, operaciones de entrada y candado del portapapeles.
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { test } from 'node:test'
import { decodePixel, runInputOp, runInputOps, withClipboardLock } from '../scripts/cdp-input.mjs'

/** PNG de 8 bits RGBA sin entrelazado con el filtro dado en cada fila (el CRC no se verifica en el decodificador). */
function png(width: number, height: number, rows: number[][], filters: number[], colorType = 6): Buffer {
  const bpp = colorType === 6 ? 4 : 3
  const stride = width * bpp
  const raw = Buffer.alloc(height * (stride + 1))
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = filters[y]
    for (let i = 0; i < stride; i++) raw[y * (stride + 1) + 1 + i] = rows[y][i]
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    return Buffer.concat([len, Buffer.from(type, 'ascii'), data, Buffer.alloc(4)])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = colorType
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

test('decodePixel lee pixeles de un PNG RGBA sin filtro', () => {
  const buf = png(2, 2, [[255, 0, 0, 255, 0, 255, 0, 255], [0, 0, 255, 255, 10, 20, 30, 40]], [0, 0])
  assert.deepEqual(decodePixel(buf, 0, 0), [255, 0, 0, 255])
  assert.deepEqual(decodePixel(buf, 1, 0), [0, 255, 0, 255])
  assert.deepEqual(decodePixel(buf, 0, 1), [0, 0, 255, 255])
  assert.deepEqual(decodePixel(buf, 1, 1), [10, 20, 30, 40])
})

test('decodePixel deshace los filtros sub, up, promedio y Paeth', () => {
  // Fila 0 con sub (cada byte es la diferencia con el pixel de la izquierda), fila 1 con up, fila 2 promedio, fila 3 Paeth.
  const target = [[10, 20, 30, 255, 40, 60, 90, 255], [12, 22, 32, 255, 44, 64, 94, 255], [14, 24, 34, 255, 48, 68, 98, 255], [16, 26, 36, 255, 52, 72, 102, 255]]
  const sub = [10, 20, 30, 255, 30, 40, 60, 0]
  const up = target[1].map((v, i) => (v - target[0][i]) & 255)
  const avg = target[2].map((v, i) => {
    const a = i >= 4 ? target[2][i - 4] : 0
    const b = target[1][i]
    return (v - ((a + b) >> 1)) & 255
  })
  const paeth = target[3].map((v, i) => {
    const a = i >= 4 ? target[3][i - 4] : 0
    const b = target[2][i]
    const c = i >= 4 ? target[2][i - 4] : 0
    const p = a + b - c
    const pa = Math.abs(p - a)
    const pb = Math.abs(p - b)
    const pc = Math.abs(p - c)
    return (v - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255
  })
  const buf = png(2, 4, [sub, up, avg, paeth], [1, 2, 3, 4])
  for (let y = 0; y < 4; y++) for (let x = 0; x < 2; x++) assert.deepEqual(decodePixel(buf, x, y), target[y].slice(x * 4, x * 4 + 4), `(${x}, ${y})`)
})

test('decodePixel admite RGB (alfa 255) y devuelve null fuera de rango o con datos corruptos', () => {
  const buf = png(2, 1, [[1, 2, 3, 4, 5, 6]], [0], 2)
  assert.deepEqual(decodePixel(buf, 1, 0), [4, 5, 6, 255])
  assert.equal(decodePixel(buf, 2, 0), null)
  assert.equal(decodePixel(buf, 0, 1), null)
  assert.equal(decodePixel(buf, -1, 0), null)
  assert.equal(decodePixel(Buffer.from('no es un png'), 0, 0), null)
})

test('runInputOp traduce cada operacion a eventos CDP y rechaza las desconocidas sin lanzar', async () => {
  const sent: Array<{ method: string; params: Record<string, unknown> }> = []
  const send = async (method: string, params: Record<string, unknown>) => { sent.push({ method, params }); return {} }
  assert.deepEqual(await runInputOp(send, { t: 'key', key: 'a', code: 'KeyA', vk: 65, text: 'a' }), { ok: true })
  assert.deepEqual(sent.map((s) => `${s.method}:${s.params.type}`), ['Input.dispatchKeyEvent:keyDown', 'Input.dispatchKeyEvent:keyUp'])
  assert.equal(sent[0].params.text, 'a')
  sent.length = 0
  await runInputOp(send, { t: 'raw', key: 'Tab', code: 'Tab', vk: 9 })
  assert.equal(sent[0].params.type, 'rawKeyDown')
  assert.equal(sent[0].params.text, undefined)
  sent.length = 0
  await runInputOp(send, { t: 'cmd', command: 'paste' })
  assert.deepEqual(sent[0].params.commands, ['paste'])
  sent.length = 0
  await runInputOp(send, { t: 'insert', text: 'x' })
  assert.equal(sent[0].method, 'Input.insertText')
  sent.length = 0
  await runInputOp(send, { t: 'wheel', x: 5, y: 6, dy: 120 })
  assert.equal(sent[1].params.type, 'mouseWheel')
  sent.length = 0
  await runInputOp(send, { t: 'rclick', x: 1, y: 2 })
  assert.equal(sent[1].params.button, 'right')
  sent.length = 0
  await runInputOp(send, { t: 'drag', x: 1, y: 2, x2: 50, y2: 2 })
  assert.deepEqual(sent.map((s) => s.params.type), ['mouseMoved', 'mousePressed', 'mouseMoved', 'mouseMoved', 'mouseReleased'])
  sent.length = 0
  await runInputOp(send, { t: 'touch', x: 1, y: 2 })
  assert.deepEqual(sent.map((s) => s.params.type), ['touchStart', 'touchMove', 'touchEnd'])
  const unknown = await runInputOp(send, { t: 'nope' })
  assert.equal(unknown.ok, false)
  const failing = await runInputOp(async () => { throw new Error('cdp caido') }, { t: 'insert', text: 'x' })
  assert.equal(failing.ok, false)
  assert.match(String(failing.error), /cdp caido/)
})

test('las secuencias con portapapeles se ejecutan una a una (candado) y las demas en paralelo', async () => {
  const order: string[] = []
  const slow = (tag: string) => async (method: string, params: { commands?: string[] }) => {
    if (params.commands) order.push(`${tag}:${params.commands[0]}`)
    await new Promise((ok) => setTimeout(ok, 15))
    return {}
  }
  const seq = [{ t: 'cmd', command: 'copy' }, { t: 'cmd', command: 'paste' }]
  await Promise.all([runInputOps(slow('A'), seq, 0), runInputOps(slow('B'), seq, 0)])
  // Sin candado se intercalarian (A:copy B:copy A:paste B:paste); con candado cada secuencia va entera.
  assert.deepEqual(order, ['A:copy', 'A:paste', 'B:copy', 'B:paste'])
  const r = await withClipboardLock(async () => 7)
  assert.equal(r, 7)
})
