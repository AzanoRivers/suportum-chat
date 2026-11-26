// Pruebas de los mensajes del flujo de autenticacion (lib/authErrors.ts, lib/captchaApi.ts e i18n): ningun texto revela
// si una cuenta existe, esta inactiva o fallo la contrasena.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loginErrorKey, setupErrorKey } from '../src/lib/authErrors.ts'
import { classifyRegisterFailure, failureMessageKey } from '../src/lib/captchaApi.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

const lookup = (dict: unknown, key: string): string => {
  const v = key.split('.').reduce<unknown>((acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined), dict)
  return typeof v === 'string' ? v : ''
}

test('login: todo fallo de credenciales usa UNA sola clave generica', () => {
  for (const code of ['AUTH_INVALID_CREDENTIALS', 'USER_NOT_FOUND', 'USER_INACTIVE', 'INVALID_CREDENTIALS']) {
    assert.equal(loginErrorKey(code), 'errors.AUTH_INVALID_CREDENTIALS', code)
  }
})

test('login: el texto generico es "Datos inválidos" / "Invalid details"', () => {
  assert.equal(lookup(es, 'errors.AUTH_INVALID_CREDENTIALS'), 'Datos inválidos')
  assert.equal(lookup(en, 'errors.AUTH_INVALID_CREDENTIALS'), 'Invalid details')
})

test('login: otros codigos conservan su clave y sin codigo cae en INTERNAL_ERROR', () => {
  assert.equal(loginErrorKey('RATE_LIMITED'), 'errors.RATE_LIMITED')
  assert.equal(loginErrorKey('USER_BANNED'), 'errors.USER_BANNED')
  assert.equal(loginErrorKey(undefined), 'errors.INTERNAL_ERROR')
  assert.equal(loginErrorKey(null), 'errors.INTERNAL_ERROR')
})

test('registro: cada codigo de choque de datos apunta al mensaje generico', () => {
  for (const code of ['DATA_IN_USE', 'EMAIL_TAKEN', 'USERNAME_TAKEN']) {
    const f = classifyRegisterFailure(409, { error: { code } }, null)
    assert.equal(failureMessageKey(f), 'errors.DATA_IN_USE', code)
  }
})

test('setup: correo o usuario repetido dan UNA sola clave generica, el resto conserva su codigo', () => {
  for (const code of ['DATA_IN_USE', 'EMAIL_TAKEN', 'USERNAME_TAKEN']) {
    assert.equal(setupErrorKey(code), 'errors.DATA_IN_USE', code)
  }
  assert.equal(setupErrorKey('VALIDATION_ERROR'), 'errors.VALIDATION_ERROR')
  assert.equal(setupErrorKey(null), 'errors.INTERNAL_ERROR')
  assert.ok(lookup(es, setupErrorKey('EMAIL_TAKEN')).length > 0)
  assert.ok(lookup(en, setupErrorKey('USERNAME_TAKEN')).length > 0)
})

// Palabras que delatan la existencia (o el estado) de una cuenta.
const FORBIDDEN: RegExp[] = [
  /contraseña incorrecta/i, /contrasena incorrecta/i, /usuario no existe/i, /no existe el usuario/i,
  /correo no registrado/i, /correo.*no.*registrad/i, /ya está registrado/i, /ya esta registrado/i, /ya existe/i,
  /nombre de usuario ya/i, /incorrect password/i, /wrong password/i, /user does not exist/i, /no such user/i,
  /not registered/i, /already registered/i, /already exists/i, /already in use/i, /username is taken/i, /email is taken/i,
]

// Claves que se muestran en login, registro y sesion (no incluye crear usuario como admin, donde decir el dato es util).
const AUTH_KEYS = [
  'errors.AUTH_INVALID_CREDENTIALS', 'errors.AUTH_SESSION_REVOKED', 'errors.AUTH_MISSING_TOKEN', 'errors.AUTH_TOKEN_EXPIRED',
  'errors.AUTH_TOKEN_INVALID', 'errors.AUTH_REFRESH_EXPIRED', 'errors.DATA_IN_USE', 'errors.VALIDATION_ERROR',
  'errors.RATE_LIMITED', 'errors.NETWORK_ERROR', 'errors.INTERNAL_ERROR',
  'captcha.errors.invalid', 'captcha.errors.blocked', 'captcha.errors.service', 'captcha.errors.empty', 'captcha.errors.renewed',
  'session.expiredTitle', 'session.expiredBody',
]

test('ningun texto del flujo de auth revela si una cuenta existe, en es y en', () => {
  for (const [name, dict] of [['es', es], ['en', en]] as const) {
    for (const key of AUTH_KEYS) {
      const text = lookup(dict, key)
      assert.ok(text.length > 0, `${name}:${key} existe`)
      for (const re of FORBIDDEN) assert.ok(!re.test(text), `${name}:${key} contiene ${re}`)
    }
  }
})

test('los textos de auth no llevan em dash', () => {
  for (const dict of [es, en]) for (const key of AUTH_KEYS) assert.ok(!lookup(dict, key).includes(String.fromCharCode(0x2014)))
})
