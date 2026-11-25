// Pruebas del captcha de registro: dibujo, glitch, mapeo de errores amables, Retry-After y maquina de estados.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  bufferScale, bufferSize, clampCoord, drawChallenge, drawScanlines, STROKE_WIDTH, NOISE_ALPHA,
  type DrawContext,
} from '../src/lib/captchaDraw.ts'
import {
  GLITCH_DURATION_MS, MAX_BANDS, createGlitchFrame, createRng, fillGlitchFrame, glitchDuration, glitchIntensity,
} from '../src/lib/captchaGlitch.ts'
import {
  captchaPayload, captchaReducer, captchaRequired, initialCaptchaState, isAnswerValid, parseChallenge,
  retryDelayMs, sanitizeAnswer, shouldRetryWithSameChallenge, type CaptchaChallenge, type CaptchaEvent, type CaptchaState,
} from '../src/lib/captchaMachine.ts'
import {
  classifyCaptchaResponse, classifyRegisterFailure, clampRetryAfterMs, failureMessageKey, failureNeedsNewChallenge,
  type RegisterFailure,
} from '../src/lib/captchaApi.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

const RAW = {
  captcha_id: 'abc',
  width: 220,
  height: 80,
  strokes: [[[10.5, 20], [30, 40.2]], [[5, 5], [6, 6], [7, 9]]],
  noise: [[[0, 0], [220, 80]]],
  expires_in: 120,
}

function challenge(id = 'abc'): CaptchaChallenge {
  const c = parseChallenge({ ...RAW, captcha_id: id })
  assert.ok(c)
  return c
}

function resolve(dict: unknown, key: string): string {
  let cur: unknown = dict
  for (const part of key.split('.')) cur = (cur as Record<string, unknown>)[part]
  assert.equal(typeof cur, 'string', key)
  return cur as string
}

// captchaDraw

interface Call { fn: string; args: number[] }

function fakeCtx() {
  const calls: Call[] = []
  const ctx = {
    lineCap: 'butt', lineJoin: 'miter', lineWidth: 0, strokeStyle: '', fillStyle: '', globalAlpha: 1,
    beginPath: () => calls.push({ fn: 'beginPath', args: [] }),
    moveTo: (x: number, y: number) => calls.push({ fn: 'moveTo', args: [x, y] }),
    lineTo: (x: number, y: number) => calls.push({ fn: 'lineTo', args: [x, y] }),
    stroke: () => calls.push({ fn: 'stroke', args: [] }),
    fillRect: (x: number, y: number, w: number, h: number) => calls.push({ fn: 'fillRect', args: [x, y, w, h] }),
    clearRect: () => {},
  }
  return { ctx: ctx as unknown as DrawContext & typeof ctx, calls }
}

test('bufferScale acota el devicePixelRatio y tolera valores raros', () => {
  assert.equal(bufferScale(2), 2)
  assert.equal(bufferScale(0.5), 1)
  assert.equal(bufferScale(5), 3)
  assert.equal(bufferScale(Number.NaN), 1)
  assert.equal(bufferScale(Infinity), 1)
  assert.equal(bufferScale(undefined as unknown as number), 1)
})

test('bufferSize es ancho y alto por la escala, redondeado y nunca menor a 1', () => {
  assert.deepEqual(bufferSize(220, 80, 2), { w: 440, h: 160 })
  assert.deepEqual(bufferSize(220, 80, 1.5), { w: 330, h: 120 })
  assert.deepEqual(bufferSize(0, 0, 1), { w: 1, h: 1 })
})

test('clampCoord mantiene el trazo dentro del lienzo', () => {
  assert.equal(clampCoord(-5, 220), 0)
  assert.equal(clampCoord(300, 220), 220)
  assert.equal(clampCoord(10.5, 220), 10.5)
  assert.equal(clampCoord(Number.NaN, 220), 0)
})

test('drawChallenge escala a pixeles, redondea trazos y respeta los limites del canvas', () => {
  const { ctx, calls } = fakeCtx()
  const c = parseChallenge({ ...RAW, strokes: [[[-10, 500], [400, -3]]] })
  assert.ok(c)
  const segments = drawChallenge(ctx, c, 2, { stroke: '#111', noise: '#222', scanline: '#333' })
  assert.equal(ctx.lineCap, 'round')
  assert.equal(ctx.lineJoin, 'round')
  assert.equal(ctx.lineWidth, STROKE_WIDTH * 2)
  assert.equal(segments, 2) // 1 de ruido + 1 de trazos
  for (const call of calls) {
    if (call.fn === 'moveTo' || call.fn === 'lineTo') {
      assert.ok(call.args[0] >= 0 && call.args[0] <= 440)
      assert.ok(call.args[1] >= 0 && call.args[1] <= 160)
    }
  }
  const lastMove = calls.filter((x) => x.fn === 'moveTo').at(-1)
  assert.deepEqual(lastMove?.args, [0, 160])
})

test('drawChallenge pinta el ruido mas tenue que los trazos', () => {
  const alphas: number[] = []
  const { ctx } = fakeCtx()
  const orig = ctx.stroke
  ctx.stroke = (() => { alphas.push(ctx.globalAlpha); return orig() }) as typeof ctx.stroke
  drawChallenge(ctx, challenge(), 1, { stroke: '#111', noise: '#222', scanline: '#333' })
  assert.deepEqual(alphas, [NOISE_ALPHA, 1])
})

test('drawScanlines dibuja lineas finas una vez, dentro del lienzo', () => {
  const { ctx, calls } = fakeCtx()
  const n = drawScanlines(ctx, 220, 80, 2, '#fff')
  assert.equal(n, Math.ceil(80 / 3))
  assert.ok(calls.every((c) => c.args[1] + c.args[3] <= 160 + 2 && c.args[2] === 440))
  assert.equal(ctx.globalAlpha, 1)
})

// captchaGlitch

function frames(seed: number, reduced = false) {
  const rng = createRng(seed)
  const f = createGlitchFrame()
  const out: string[] = []
  for (let p = 0; p <= 1.0001; p += 0.1) {
    fillGlitchFrame(f, p, 80, rng, reduced)
    out.push(JSON.stringify({ n: f.bandCount, s: f.split, a: f.alpha, b: f.bands.slice(0, f.bandCount) }))
  }
  return out
}

test('el glitch es determinista con la misma semilla y cambia con otra', () => {
  assert.deepEqual(frames(7), frames(7))
  assert.notDeepEqual(frames(7), frames(8))
})

test('las bandas quedan dentro del alto y su desplazamiento decrece', () => {
  const rng = createRng(1)
  const f = createGlitchFrame()
  fillGlitchFrame(f, 0, 80, rng)
  assert.ok(f.bandCount >= 1 && f.bandCount <= MAX_BANDS)
  let maxEarly = 0
  for (let i = 0; i < f.bandCount; i++) {
    const b = f.bands[i]
    assert.ok(b.y >= 0 && b.y + b.h <= 80 + 1e-9)
    maxEarly = Math.max(maxEarly, Math.abs(b.dx))
  }
  fillGlitchFrame(f, 0.8, 80, rng)
  for (let i = 0; i < f.bandCount; i++) assert.ok(Math.abs(f.bands[i].dx) <= maxEarly + 18 * glitchIntensity(0.8))
  assert.ok(glitchIntensity(0.8) < glitchIntensity(0.2))
})

test('al terminar converge al dibujo limpio: sin bandas, sin separacion, opacidad 1', () => {
  const f = createGlitchFrame()
  fillGlitchFrame(f, 1, 80, createRng(3))
  assert.equal(f.bandCount, 0)
  assert.equal(f.split, 0)
  assert.equal(f.alpha, 1)
  fillGlitchFrame(f, 5, 80, createRng(3))
  assert.equal(f.bandCount, 0)
  assert.equal(glitchIntensity(1), 0)
})

test('con movimiento reducido no hay animacion: duracion 0 y un solo cuadro limpio', () => {
  assert.equal(glitchDuration(true), 0)
  assert.equal(glitchDuration(false), GLITCH_DURATION_MS)
  for (const line of frames(9, true)) {
    const f = JSON.parse(line)
    assert.equal(f.n, 0)
    assert.equal(f.s, 0)
    assert.equal(f.a, 1)
  }
})

test('el frame se reutiliza: no se crean bandas nuevas por cuadro', () => {
  const f = createGlitchFrame()
  const first = f.bands
  const ref0 = f.bands[0]
  fillGlitchFrame(f, 0.1, 80, createRng(2))
  fillGlitchFrame(f, 0.2, 80, createRng(2))
  assert.equal(f.bands, first)
  assert.equal(f.bands[0], ref0)
  assert.equal(f.bands.length, MAX_BANDS)
})

// Retry-After

test('Retry-After se acota a 30..300 s con 60 s por defecto', () => {
  assert.equal(clampRetryAfterMs('30'), 30000)
  assert.equal(clampRetryAfterMs('120'), 120000)
  assert.equal(clampRetryAfterMs('300'), 300000)
  assert.equal(clampRetryAfterMs('5'), 30000)
  assert.equal(clampRetryAfterMs('0'), 30000)
  assert.equal(clampRetryAfterMs('99999'), 300000)
  assert.equal(clampRetryAfterMs(' 90 '), 90000)
  for (const bad of [null, undefined, '', 'abc', '-5', '1.5', 'Wed, 21 Oct 2026 07:28:00 GMT', '1e3', 'NaN']) {
    assert.equal(clampRetryAfterMs(bad as string | null | undefined), 60000, String(bad))
  }
})

// Mapeo de errores amables

const TEXTS = [en, es]
const FORBIDDEN = [
  /\bIP\b/i, /\d/, /RATE_LIMITED/, /CAPTCHA_INVALID/, /INTERNAL_ERROR/, /pausa/i, /paus/i, /l[ií]mite/i, /limit/i,
  /demasiad/i, /too many/i, /bloque/i, /block/i, /global/i, /circuit/i,
]

function messageFor(f: RegisterFailure | { kind: 'network' }, dict: unknown): string {
  return resolve(dict, failureMessageKey(f))
}

test('cada fallo se mapea al mensaje esperado y los amables no filtran pistas', () => {
  const cases: Array<[RegisterFailure | { kind: 'network' }, string]> = [
    [{ kind: 'invalid', challenge: null }, 'captcha.errors.invalid'],
    [{ kind: 'blocked', retryAfterMs: 60000 }, 'captcha.errors.blocked'],
    [{ kind: 'service' }, 'captcha.errors.service'],
    [{ kind: 'network' }, 'captcha.errors.service'],
  ]
  for (const [f, key] of cases) {
    assert.equal(failureMessageKey(f), key)
    for (const dict of TEXTS) {
      const text = messageFor(f, dict)
      for (const re of FORBIDDEN) assert.ok(!re.test(text), `${key}: ${text} ~ ${re}`)
    }
  }
})

test('los textos acordados de es y en', () => {
  assert.equal(es.captcha.errors.invalid, 'Esa respuesta no es correcta. Prueba con este nuevo desafío.')
  assert.equal(es.captcha.errors.blocked, 'No pudimos crear tu cuenta en este momento. Inténtalo de nuevo en unos minutos.')
  assert.equal(es.captcha.errors.service, 'Algo salió mal de nuestro lado. Revisa tu conexión e inténtalo otra vez.')
  assert.equal(es.captcha.errors.empty, 'Escribe el resultado de la suma')
  assert.notEqual(es.captcha.errors.blocked, es.captcha.errors.service)
})

test('ningun texto del captcha lleva em dash', () => {
  const dash = String.fromCharCode(0x2014)
  for (const dict of TEXTS) assert.ok(!JSON.stringify(dict.captcha).includes(dash))
})

test('RATE_LIMITED en 429 y en cualquier estado es un solo bloqueo, sin distinguir el motivo', () => {
  const a = classifyRegisterFailure(429, { error: { code: 'RATE_LIMITED' } }, '60')
  const b = classifyRegisterFailure(429, null, null)
  const c = classifyRegisterFailure(400, { error: { code: 'RATE_LIMITED' } }, '300')
  for (const f of [a, b, c]) assert.equal(f.kind, 'blocked')
  assert.equal(failureMessageKey(a), failureMessageKey(c))
  assert.equal(a.kind === 'blocked' && a.retryAfterMs, 60000)
  assert.equal(b.kind === 'blocked' && b.retryAfterMs, 60000)
})

test('CAPTCHA_INVALID trae el desafio nuevo, y sin el pide uno aparte', () => {
  const withNew = classifyRegisterFailure(400, { error: { code: 'CAPTCHA_INVALID', captcha: { ...RAW, captcha_id: 'new' } } }, null)
  assert.equal(withNew.kind, 'invalid')
  assert.equal(withNew.kind === 'invalid' && withNew.challenge?.id, 'new')
  assert.equal(failureNeedsNewChallenge(withNew), false)
  const without = classifyRegisterFailure(400, { error: { code: 'CAPTCHA_INVALID' } }, null)
  assert.equal(without.kind === 'invalid' && without.challenge, null)
  assert.equal(failureNeedsNewChallenge(without), true)
})

test('5xx y codigos desconocidos dan el mensaje de servicio, nunca el codigo crudo', () => {
  const list: Array<[number, unknown]> = [
    [500, { error: { code: 'INTERNAL_ERROR' } }],
    [502, null],
    [400, { error: { code: 'SOMETHING_NEW', message: 'secret internal detail' } }],
    [401, { error: { code: 'AUTH_TOKEN_INVALID' } }],
    [418, 'texto'],
  ]
  for (const [status, body] of list) {
    const f = classifyRegisterFailure(status, body, null)
    assert.equal(f.kind, 'service')
    assert.equal(failureMessageKey(f), 'captcha.errors.service')
    assert.equal(failureNeedsNewChallenge(f), true)
  }
})

test('DATA_IN_USE y VALIDATION_ERROR dan su texto y gastan el captcha', () => {
  for (const code of ['DATA_IN_USE', 'VALIDATION_ERROR'] as const) {
    const f = classifyRegisterFailure(code === 'VALIDATION_ERROR' ? 400 : 409, { error: { code } }, null)
    assert.deepEqual(f, { kind: 'known', code })
    assert.equal(failureMessageKey(f), `errors.${code}`)
    assert.equal(failureNeedsNewChallenge(f), true)
    assert.ok(resolve(en, `errors.${code}`).length > 0)
    assert.ok(resolve(es, `errors.${code}`).length > 0)
  }
})

test('los codigos viejos EMAIL_TAKEN y USERNAME_TAKEN se tratan igual que DATA_IN_USE: nunca dicen cual dato choco', () => {
  for (const code of ['EMAIL_TAKEN', 'USERNAME_TAKEN']) {
    const f = classifyRegisterFailure(409, { error: { code } }, null)
    assert.deepEqual(f, { kind: 'known', code: 'DATA_IN_USE' })
    assert.equal(failureMessageKey(f), 'errors.DATA_IN_USE')
    assert.equal(failureNeedsNewChallenge(f), true)
  }
  assert.equal(resolve(es, 'errors.DATA_IN_USE'), 'Debes registrarte con datos diferentes.')
  assert.equal(resolve(en, 'errors.DATA_IN_USE'), 'Please sign up with different details.')
})

test('GET captcha: 200 valido, 404 desactivado, 429 bloqueo, resto error', () => {
  assert.equal(classifyCaptchaResponse(200, RAW, null).kind, 'ok')
  assert.equal(classifyCaptchaResponse(200, { nope: 1 }, null).kind, 'error')
  assert.equal(classifyCaptchaResponse(404, { error: { code: 'NOT_FOUND' } }, null).kind, 'disabled')
  assert.deepEqual(classifyCaptchaResponse(429, null, '45'), { kind: 'blocked', retryAfterMs: 45000 })
  assert.equal(classifyCaptchaResponse(500, null, null).kind, 'error')
})

test('parseChallenge rechaza cuerpos mal formados sin lanzar', () => {
  assert.equal(parseChallenge(null), null)
  assert.equal(parseChallenge({ ...RAW, captcha_id: '' }), null)
  assert.equal(parseChallenge({ ...RAW, strokes: [[['x', 1]]] }), null)
  assert.equal(parseChallenge({ ...RAW, width: -1 }), null)
  assert.equal(parseChallenge({ ...RAW, expires_in: 'x' })?.expiresIn, 120)
})

// Respuesta

test('la respuesta solo admite digitos, maximo 3, y se valida antes de enviar', () => {
  assert.equal(sanitizeAnswer('1a2b3c4'), '123')
  assert.equal(sanitizeAnswer(' -+x'), '')
  assert.equal(isAnswerValid(''), false)
  assert.equal(isAnswerValid('1234'), false)
  assert.equal(isAnswerValid('12'), true)
  assert.equal(isAnswerValid('1a'), false)
})

// Maquina de estados

function run(events: CaptchaEvent[], from: CaptchaState = initialCaptchaState): CaptchaState {
  return events.reduce(captchaReducer, from)
}

test('transicion normal: idle, loading, ready, submitting, ready', () => {
  let s = run([{ type: 'load', seq: 1 }])
  assert.equal(s.phase, 'loading')
  s = run([{ type: 'loaded', seq: 1, challenge: challenge('a') }], s)
  assert.equal(s.phase, 'ready')
  assert.equal(s.challengeSeq, 1)
  s = run([{ type: 'submit' }], s)
  assert.equal(s.phase, 'submitting')
  s = run([{ type: 'submitEnd' }], s)
  assert.equal(s.phase, 'ready')
})

test('submit solo desde ready', () => {
  assert.equal(run([{ type: 'submit' }]).phase, 'idle')
  assert.equal(run([{ type: 'load', seq: 1 }, { type: 'submit' }]).phase, 'loading')
})

test('una respuesta vieja se descarta', () => {
  let s = run([{ type: 'load', seq: 1 }, { type: 'load', seq: 2 }])
  s = run([{ type: 'loaded', seq: 1, challenge: challenge('old') }], s)
  assert.equal(s.phase, 'loading')
  assert.equal(s.challenge, null)
  s = run([{ type: 'failed', seq: 1 }, { type: 'disabled', seq: 1 }], s)
  assert.equal(s.phase, 'loading')
  s = run([{ type: 'loaded', seq: 2, challenge: challenge('new') }], s)
  assert.equal(s.challenge?.id, 'new')
})

test('un desafio renovado tras fallar gana a una carga pendiente y sube challengeSeq', () => {
  let s = run([{ type: 'load', seq: 1 }, { type: 'loaded', seq: 1, challenge: challenge('a') }, { type: 'submit' }])
  s = run([{ type: 'load', seq: 2 }], s)
  s = run([{ type: 'renew', seq: 3, challenge: challenge('b') }], s)
  assert.equal(s.phase, 'ready')
  assert.equal(s.challenge?.id, 'b')
  assert.equal(s.challengeSeq, 2)
  s = run([{ type: 'loaded', seq: 2, challenge: challenge('late') }], s)
  assert.equal(s.challenge?.id, 'b')
})

test('bloqueo, error de red y liberacion', () => {
  let s = run([{ type: 'load', seq: 1 }, { type: 'loaded', seq: 1, challenge: challenge() }, { type: 'block', seq: 2 }])
  assert.equal(s.phase, 'blocked')
  assert.equal(s.challenge, null)
  s = run([{ type: 'load', seq: 3 }, { type: 'failed', seq: 3 }], s)
  assert.equal(s.phase, 'error')
  s = run([{ type: 'release', seq: 4 }], s)
  assert.equal(s.phase, 'idle')
  assert.equal(s.seq, 4)
})

test('404 desactiva el captcha: no se exige ni se envian sus campos', () => {
  const res = classifyCaptchaResponse(404, null, null)
  assert.equal(res.kind, 'disabled')
  let s = run([{ type: 'load', seq: 1 }, { type: 'disabled', seq: 1 }])
  assert.equal(s.phase, 'unavailable')
  assert.equal(captchaRequired(s), false)
  assert.equal(captchaPayload(s, '12'), null)
  // si luego el servidor responde CAPTCHA_INVALID se activa con el desafio recibido
  s = run([{ type: 'renew', seq: 2, challenge: challenge('x') }], s)
  assert.equal(captchaRequired(s), true)
  assert.deepEqual(captchaPayload(s, '12'), { captcha_id: 'x', captcha_answer: '12' })
})

test('reintentos automaticos: maximo 2 con espera creciente, luego boton', () => {
  assert.equal(retryDelayMs(0), 1000)
  assert.equal(retryDelayMs(1), 3000)
  assert.equal(retryDelayMs(2), null)
  assert.equal(retryDelayMs(-1), null)
  assert.equal(retryDelayMs(Number.NaN), null)
})

test('shouldRetryWithSameChallenge: solo reenvia si el desafio vigente es el mismo que se envio', () => {
  assert.equal(shouldRetryWithSameChallenge('abc', 'abc'), true)
  assert.equal(shouldRetryWithSameChallenge('abc', 'xyz'), false)
  assert.equal(shouldRetryWithSameChallenge('abc', null), false)
  assert.equal(shouldRetryWithSameChallenge(null, 'abc'), false)
  assert.equal(shouldRetryWithSameChallenge(null, null), true) // sin captcha (servidor con captcha desactivado)
})
