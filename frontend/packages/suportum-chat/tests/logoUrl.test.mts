// URL del logo del proyecto: el backend guarda una ruta relativa al servidor del chat y el widget la resuelve contra `apiUrl`.
// Funcion pura (relativa, absoluta, blob, basura, base con y sin barra final o vacia), marca publica con logo relativo y ausente,
// actualizacion en vivo al subir o quitar el logo desde Ajustes y cableado verificado sobre la fuente (los TSX no se importan en Node).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { beforeEach, test } from 'node:test'
import { resolveLogoUrl } from '../src/lib/logoUrl.ts'
import {
  getCachedBranding,
  loadBranding,
  parseBranding,
  resetBrandingCache,
  setCachedLogoUrl,
  subscribeBranding,
} from '../src/lib/brandingStore.ts'

const src = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
const API = 'https://chat.example.test'
const REL = '/uploads/p1/branding/logo-abc.webp'

beforeEach(() => resetBrandingCache())

function fakeFetch(body: unknown) {
  return () => Promise.resolve({ json: () => Promise.resolve(body) })
}

// ── resolveLogoUrl ─────────────────────────────────────────────────

test('una ruta relativa se antepone la base del API', () => {
  assert.equal(resolveLogoUrl(API, REL), `${API}${REL}`)
})

test('la base con barra final (o varias) no genera doble barra', () => {
  assert.equal(resolveLogoUrl(`${API}/`, REL), `${API}${REL}`)
  assert.equal(resolveLogoUrl(`${API}///`, REL), `${API}${REL}`)
  assert.equal(resolveLogoUrl(`  ${API}  `, REL), `${API}${REL}`)
})

test('con apiUrl vacio o que no es texto la ruta queda tal cual (mismo origen)', () => {
  assert.equal(resolveLogoUrl('', REL), REL)
  assert.equal(resolveLogoUrl('   ', REL), REL)
  assert.equal(resolveLogoUrl(null, REL), REL)
  assert.equal(resolveLogoUrl(undefined, REL), REL)
  assert.equal(resolveLogoUrl(42, REL), REL)
})

test('una URL absoluta http o https se deja igual', () => {
  assert.equal(resolveLogoUrl(API, 'https://cdn.example.test/l.webp'), 'https://cdn.example.test/l.webp')
  assert.equal(resolveLogoUrl(API, 'http://cdn.example.test/l.webp'), 'http://cdn.example.test/l.webp')
  assert.equal(resolveLogoUrl(API, 'HTTPS://cdn.example.test/l.webp'), 'HTTPS://cdn.example.test/l.webp')
})

test('blob: (vista previa local) se deja igual', () => {
  assert.equal(resolveLogoUrl(API, 'blob:https://site.test/1234-abcd'), 'blob:https://site.test/1234-abcd')
})

test('null, vacio y valores que no son texto dan null', () => {
  for (const junk of [null, undefined, '', '   ', 0, 7, true, {}, [], [REL], () => REL, Symbol('x')]) {
    assert.equal(resolveLogoUrl(API, junk), null)
  }
})

test('esquemas peligrosos y texto suelto dan null', () => {
  for (const junk of [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:image/png;base64,AAAA',
    'file:///etc/passwd',
    'ftp://host/l.webp',
    'logo.webp',
    'uploads/p1/logo.webp',
    '//evil.example.test/l.webp',
    '/\\evil.example.test/l.webp',
  ]) {
    assert.equal(resolveLogoUrl(API, junk), null, junk)
  }
})

// ── brandingStore ──────────────────────────────────────────────────

test('parseBranding resuelve el logo relativo contra apiUrl y da null si falta', () => {
  assert.equal(parseBranding(API, { logo_url: REL }).logoUrl, `${API}${REL}`)
  assert.equal(parseBranding(`${API}/`, { logo_url: REL }).logoUrl, `${API}${REL}`)
  assert.equal(parseBranding(API, { logo_url: null }).logoUrl, null)
  assert.equal(parseBranding(API, { logo_url: '' }).logoUrl, null)
  assert.equal(parseBranding(API, {}).logoUrl, null)
  assert.equal(parseBranding(API, { logo_url: 5 }).logoUrl, null)
  assert.equal(parseBranding(API, { logo_url: 'javascript:alert(1)' }).logoUrl, null)
  assert.equal(parseBranding(API, null).logoUrl, null)
})

test('setCachedLogoUrl cambia el logo en vivo (subir) y lo quita (null), avisando a los suscritos', async () => {
  await loadBranding(API, '', fakeFetch({ logo_url: null, project_name: 'Acme' }))
  assert.equal(getCachedBranding(API)?.logoUrl, null)
  let calls = 0
  const off = subscribeBranding(() => { calls++ })

  setCachedLogoUrl(API, '', REL)
  assert.equal(getCachedBranding(API)?.logoUrl, `${API}${REL}`)
  assert.equal(getCachedBranding(API)?.projectName, 'Acme')
  assert.equal(calls, 1)

  // Mismo valor: sin aviso.
  setCachedLogoUrl(API, '', REL)
  assert.equal(calls, 1)

  // Logo nuevo con otro nombre (el backend usa uuid): la URL cambia, asi que el navegador no sirve la imagen vieja de su cache.
  setCachedLogoUrl(API, '', '/uploads/p1/branding/logo-def.webp')
  assert.equal(getCachedBranding(API)?.logoUrl, `${API}/uploads/p1/branding/logo-def.webp`)
  assert.equal(calls, 2)

  setCachedLogoUrl(API, '', null)
  assert.equal(getCachedBranding(API)?.logoUrl, null)
  assert.equal(calls, 3)
  off()
})

test('setCachedLogoUrl no hace nada si la marca de ese apiUrl no esta cacheada', () => {
  let calls = 0
  subscribeBranding(() => { calls++ })
  setCachedLogoUrl(API, '', REL)
  assert.equal(getCachedBranding(API), undefined)
  assert.equal(calls, 0)
})

// ── cableado (fuente) ──────────────────────────────────────────────

test('LogoUploader resuelve la URL con el helper y no usa currentUrl tal cual como src', () => {
  const source = src('molecules/LogoUploader.tsx')
  assert.match(source, /import \{ resolveLogoUrl \} from '\.\.\/lib\/logoUrl'/)
  assert.match(source, /resolveLogoUrl\(apiUrl, currentUrl\)/)
  assert.doesNotMatch(source, /previewUrl \?\? currentUrl/)
})

test('brandingStore usa el helper y ya no concatena el logo a mano', () => {
  const source = src('lib/brandingStore.ts')
  assert.match(source, /resolveLogoUrl\(apiUrl, raw\.logo_url\)/)
  assert.doesNotMatch(source, /\$\{apiUrl\}\$\{raw\.logo_url\}/)
})

test('useProjectSettings refresca el logo cacheado al guardar logo_url', () => {
  const source = src('hooks/useProjectSettings.ts')
  assert.match(source, /setCachedLogoUrl/)
  assert.match(source, /'logo_url' in data\.settings/)
})

test('el helper no usa throw ni em dash', () => {
  const source = src('lib/logoUrl.ts')
  assert.doesNotMatch(source, /\bthrow\b/)
  assert.equal(source.includes(String.fromCharCode(0x2014)), false)
})
