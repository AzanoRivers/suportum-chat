// Entrada REAL por CDP para el verificador de aislamiento (feature 19, ronda de revision, M2 y M3). Lo usa `isolation-run.mjs`.
//
// La pagina (`apps/demo/isolation/check.js`) pide secuencias de entrada con `window.__ISOLATION_INPUT__ = { n, ops }` y pixeles con
// `window.__ISOLATION_PIXEL__ = { n, x, y }`; el runner las ejecuta con `Input.dispatch*Event` y `Page.captureScreenshot` (hit-testing y
// teclado de verdad, no `el.click()` ni eventos sinteticos) y confirma con `__ISOLATION_INPUT_DONE__` y `__ISOLATION_PIXEL_RESULT__`.
// Sin `throw`: los errores de CDP se devuelven como `{ ok: false, error }`.
import { inflateSync } from 'node:zlib'

/**
 * Operaciones de entrada (`op.t`):
 *   key    { key, code, vk, text }  pulsacion con texto (keyDown con `text` y keyUp): lo que escribe un usuario
 *   raw    { key, code, vk }        tecla sin texto (Tab, Escape, flechas): rawKeyDown y keyUp
 *   cmd    { command }              orden de edicion del navegador (selectAll, copy, cut, paste) sobre el elemento enfocado
 *   insert { text }                 Input.insertText (IME, autocompletado, pegado del sistema)
 *   click, rclick { x, y }          clic izquierdo o derecho
 *   move   { x, y }                 mover el raton
 *   drag   { x, y, x2, y2 }         pulsar, arrastrar y soltar (seleccion de texto)
 *   wheel  { x, y, dy }             rueda del raton
 *   touch  { x, y }                 toque (touchStart, touchMove, touchEnd)
 */
export async function runInputOp(send, op) {
  try {
    switch (op.t) {
      case 'key': {
        const base = { key: op.key, code: op.code, windowsVirtualKeyCode: op.vk, nativeVirtualKeyCode: op.vk }
        await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: op.text, unmodifiedText: op.text })
        await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
        return { ok: true }
      }
      case 'raw': {
        const base = { key: op.key, code: op.code, windowsVirtualKeyCode: op.vk, nativeVirtualKeyCode: op.vk }
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
        await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
        return { ok: true }
      }
      case 'cmd':
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'x', commands: [op.command] })
        return { ok: true }
      case 'insert':
        await send('Input.insertText', { text: op.text })
        return { ok: true }
      case 'move':
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: op.x, y: op.y, button: 'none' })
        return { ok: true }
      case 'click':
      case 'rclick': {
        const button = op.t === 'rclick' ? 'right' : 'left'
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: op.x, y: op.y, button: 'none' })
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: op.x, y: op.y, button, clickCount: 1 })
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: op.x, y: op.y, button, clickCount: 1 })
        return { ok: true }
      }
      case 'drag':
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: op.x, y: op.y, button: 'none' })
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: op.x, y: op.y, button: 'left', buttons: 1, clickCount: 1 })
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round((op.x + op.x2) / 2), y: op.y2, button: 'left', buttons: 1 })
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: op.x2, y: op.y2, button: 'left', buttons: 1 })
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: op.x2, y: op.y2, button: 'left', buttons: 0, clickCount: 1 })
        return { ok: true }
      case 'wheel':
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: op.x, y: op.y, button: 'none' })
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: op.x, y: op.y, deltaX: 0, deltaY: op.dy })
        return { ok: true }
      case 'touch':
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: op.x, y: op.y }] })
        await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: op.x, y: op.y + 12 }] })
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        return { ok: true }
      default:
        return { ok: false, error: `operacion de entrada desconocida: ${op.t}` }
    }
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) }
  }
}

/**
 * Exclusion mutua del portapapeles. El de Chrome headless es UNO por navegador (en proceso, no toca el del sistema) y las paginas del
 * runner corren en paralelo: sin esto un `copy` de una pagina pisa el `paste` de otra. Una secuencia con copy, cut o paste se ejecuta
 * entera dentro del candado (por eso cada peticion de la pagina es autocontenida: copia y pega en la misma peticion).
 */
let clipboardChain = Promise.resolve()
export function withClipboardLock(fn) {
  const run = clipboardChain.then(fn, fn)
  clipboardChain = run.then(() => undefined, () => undefined)
  return run
}

const usesClipboard = (ops) => ops.some((op) => op.t === 'cmd' && ['copy', 'cut', 'paste'].includes(op.command))

/** Ejecuta una lista de operaciones en orden (con una pausa corta entre ellas para que el navegador procese cada evento). */
export async function runInputOps(send, ops, pauseMs = 25) {
  const run = async () => {
    for (const op of ops) {
      const r = await runInputOp(send, op)
      if (!r.ok) return r
      await new Promise((ok) => setTimeout(ok, pauseMs))
    }
    return { ok: true }
  }
  return usesClipboard(ops) ? withClipboardLock(run) : run()
}

/**
 * Decodifica un PNG de 8 bits sin entrelazado (RGB o RGBA, lo que emite Chrome) y devuelve el pixel (x, y) como [r, g, b, a], o null.
 * Implementa los cinco filtros de PNG (ninguno, sub, up, promedio y Paeth): sin dependencias.
 */
export function decodePixel(png, x, y) {
  try {
    let o = 8
    let width = 0
    let height = 0
    let colorType = -1
    let bitDepth = 0
    let interlace = 0
    const idat = []
    while (o + 8 <= png.length) {
      const len = png.readUInt32BE(o)
      const type = png.toString('ascii', o + 4, o + 8)
      const data = png.subarray(o + 8, o + 8 + len)
      if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; interlace = data[12] } else if (type === 'IDAT') idat.push(data)
      o += 12 + len
    }
    if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2) || interlace !== 0 || x < 0 || y < 0 || x >= width || y >= height) return null
    const bpp = colorType === 6 ? 4 : 3
    const stride = width * bpp
    const raw = inflateSync(Buffer.concat(idat))
    const out = Buffer.alloc(height * stride)
    for (let row = 0; row < height; row++) {
      const filter = raw[row * (stride + 1)]
      for (let i = 0; i < stride; i++) {
        const v = raw[row * (stride + 1) + 1 + i]
        const a = i >= bpp ? out[row * stride + i - bpp] : 0
        const b = row > 0 ? out[(row - 1) * stride + i] : 0
        const c = i >= bpp && row > 0 ? out[(row - 1) * stride + i - bpp] : 0
        let r = v
        if (filter === 1) r = v + a
        else if (filter === 2) r = v + b
        else if (filter === 3) r = v + ((a + b) >> 1)
        else if (filter === 4) {
          const pp = a + b - c
          const pa = Math.abs(pp - a)
          const pb = Math.abs(pp - b)
          const pc = Math.abs(pp - c)
          r = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
        }
        out[row * stride + i] = r & 255
      }
    }
    const at = y * stride + x * bpp
    return [out[at], out[at + 1], out[at + 2], bpp === 4 ? out[at + 3] : 255]
  } catch {
    return null
  }
}

/**
 * Color RGBA del pixel (x, y) del VIEWPORT, de una captura de la pantalla entera (`Page.captureScreenshot` sin `clip`). Un `clip` NO sirve:
 * medido, una captura recortada no pinta los efectos de la capa superior (el `::backdrop` con `backdrop-filter` o `filter` sale blanco) y
 * ademas va en coordenadas de documento. La pantalla entera es lo que ve el usuario.
 */
export async function samplePixel(send, x, y) {
  try {
    const shot = await send('Page.captureScreenshot', { format: 'png' })
    return decodePixel(Buffer.from(shot.data, 'base64'), x, y)
  } catch {
    return null
  }
}
