// Notas personales: lectura defensiva de la API, validacion, extracto de la tarjeta, contadores, store en memoria y paridad
// de i18n (es y en) de la app.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  MAX_NOTES,
  NOTE_BODY_MAX,
  NOTE_TITLE_MAX,
  canCreateNote,
  counterWarn,
  excerpt,
  parseNote,
  parseNotes,
  positionLabel,
  validateNote,
} from '../src/lib/notes.ts'
import { useNoteStore } from '../src/store/noteStore.ts'
import { en } from '../src/i18n/en.ts'
import { es } from '../src/i18n/es.ts'

const raw = (id: string, title: string, position: number) => ({
  id, title, body: 'cuerpo', position, created_at: '2026-12-04T10:00:00Z', updated_at: '2026-12-04T10:00:00Z',
})

test('parseNote convierte snake_case y rechaza entradas sin id o titulo', () => {
  assert.deepEqual(parseNote(raw('n1', 'Hola', 2)), {
    id: 'n1', title: 'Hola', body: 'cuerpo', position: 2, color: null, createdAt: '2026-12-04T10:00:00Z', updatedAt: '2026-12-04T10:00:00Z',
  })
  for (const bad of [null, undefined, 'x', 5, [], {}, { id: 'n1' }, { title: 'x' }, { id: '', title: 'x' }, { id: 'n', title: '' }]) {
    assert.equal(parseNote(bad), null)
  }
})

test('parseNote tolera cuerpo y fechas ausentes o raros', () => {
  const n = parseNote({ id: 'n1', title: 'T', body: 5, position: 'x', created_at: null })
  assert.equal(n?.body, '')
  assert.equal(n?.position, 0)
  assert.equal(n?.createdAt, '')
})

test('parseNotes ordena por position, descarta invalidas y repetidas, y acepta un arreglo', () => {
  const list = parseNotes({ notes: [raw('b', 'B', 1), { basura: true }, raw('a', 'A', 0), raw('b', 'B2', 5)] })
  assert.deepEqual(list.map((n) => n.id), ['a', 'b'])
  assert.deepEqual(parseNotes([raw('x', 'X', 0)]).map((n) => n.id), ['x'])
  for (const bad of [null, undefined, {}, { notes: 'no' }, 'x']) assert.deepEqual(parseNotes(bad), [])
})

test('parseNotes conserva el orden de llegada con la misma position', () => {
  const list = parseNotes({ notes: [raw('a', 'A', 0), raw('b', 'B', 0), raw('c', 'C', 0)] })
  assert.deepEqual(list.map((n) => n.id), ['a', 'b', 'c'])
})

test('validateNote: titulo de 1 a 100 sin espacios sobrantes y cuerpo de hasta 5000', () => {
  assert.deepEqual(validateNote('  Hola  ', 'texto'), { ok: true, title: 'Hola', body: 'texto' })
  assert.deepEqual(validateNote('x'.repeat(NOTE_TITLE_MAX), ''), { ok: true, title: 'x'.repeat(NOTE_TITLE_MAX), body: '' })
  assert.deepEqual(validateNote('   ', 'a'), { ok: false, code: 'TITLE_REQUIRED' })
  assert.deepEqual(validateNote('x'.repeat(NOTE_TITLE_MAX + 1), ''), { ok: false, code: 'TITLE_TOO_LONG' })
  assert.deepEqual(validateNote('t', 'x'.repeat(NOTE_BODY_MAX + 1)), { ok: false, code: 'BODY_TOO_LONG' })
  assert.equal(validateNote('t', 'x'.repeat(NOTE_BODY_MAX)).ok, true)
})

test('validateNote deja el texto tal cual (nunca se interpreta como HTML)', () => {
  const r = validateNote('<b>hola</b>', '<script>alert(1)</script>')
  assert.deepEqual(r, { ok: true, title: '<b>hola</b>', body: '<script>alert(1)</script>' })
})

test('excerpt colapsa espacios, recorta con puntos suspensivos y no inventa nada si esta vacio', () => {
  assert.equal(excerpt('  uno\n\n dos \t tres  '), 'uno dos tres')
  assert.equal(excerpt(''), '')
  const long = excerpt('a'.repeat(300), 10)
  assert.equal(long, `${'a'.repeat(10)}...`)
  assert.equal(excerpt('corto', 10), 'corto')
})

test('counterWarn destaca cerca del limite y canCreateNote respeta el maximo', () => {
  assert.equal(counterWarn(10, 100), false)
  assert.equal(counterWarn(90, 100), true)
  assert.equal(counterWarn(100, 100), true)
  assert.equal(canCreateNote(MAX_NOTES - 1), true)
  assert.equal(canCreateNote(MAX_NOTES), false)
})

test('positionLabel da la posicion visible acotada', () => {
  assert.deepEqual(positionLabel(0, 5), { position: 1, total: 5 })
  assert.deepEqual(positionLabel(4, 5), { position: 5, total: 5 })
  assert.deepEqual(positionLabel(99, 5), { position: 5, total: 5 })
})

test('noteStore: upsert agrega al final o reemplaza, applyIds reordena y reset limpia e invalida', () => {
  const s = useNoteStore.getState()
  s.reset()
  const mk = (id: string) => parseNote(raw(id, id.toUpperCase(), 0))!
  s.setNotes([mk('a'), mk('b')])
  s.upsertNote(mk('c'))
  assert.deepEqual(useNoteStore.getState().notes.map((n) => n.id), ['a', 'b', 'c'])
  s.upsertNote({ ...mk('a'), title: 'nuevo' })
  assert.equal(useNoteStore.getState().notes[0].title, 'nuevo')
  s.applyIds(['c', 'a', 'b'])
  assert.deepEqual(useNoteStore.getState().notes.map((n) => n.id), ['c', 'a', 'b'])
  s.removeNote('a')
  assert.deepEqual(useNoteStore.getState().notes.map((n) => n.id), ['c', 'b'])
  const epoch = useNoteStore.getState().epoch
  s.reset()
  assert.deepEqual(useNoteStore.getState().notes, [])
  assert.equal(useNoteStore.getState().hasLoaded, false)
  assert.equal(useNoteStore.getState().epoch, epoch + 1)
})

test('la app Notas tiene sus textos en es y en con las mismas claves', () => {
  const keys = (obj: unknown, prefix = ''): string[] =>
    obj && typeof obj === 'object'
      ? Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => keys(v, `${prefix}${k}.`))
      : [prefix.slice(0, -1)]
  const enKeys = keys((en as unknown as { notes: unknown }).notes).sort()
  const esKeys = keys((es as unknown as { notes: unknown }).notes).sort()
  assert.deepEqual(enKeys, esKeys)
  assert.ok(enKeys.length > 20)
  for (const dict of [en, es]) {
    const d = dict as unknown as { errors: Record<string, string>; launcher: { tips: Record<string, string> } }
    assert.equal(typeof d.errors.NOTES_LIMIT, 'string')
    assert.ok(d.launcher.tips.notes.length > 0 && d.launcher.tips.notes.length <= 80)
  }
  // la etiqueta del icono es corta (regla del home: pocos px utiles)
  assert.ok((en as unknown as { notes: { title: string } }).notes.title.length <= 8)
  assert.ok((es as unknown as { notes: { title: string } }).notes.title.length <= 8)
})

test('parseNote lee el color #rrggbb, lo pasa a minusculas y descarta todo lo demas', () => {
  assert.equal(parseNote({ ...raw('n1', 'T', 0), color: '#FFAA00' })?.color, '#ffaa00')
  assert.equal(parseNote({ ...raw('n1', 'T', 0), color: '#ffaa00' })?.color, '#ffaa00')
  assert.equal(parseNote(raw('n1', 'T', 0))?.color, null)
  for (const bad of [null, 'red', '#fff', '#ffaa00ff', 'javascript:alert(1)', 'rgb(1,2,3)', 5, {}, 'url(x)']) {
    assert.equal(parseNote({ ...raw('n1', 'T', 0), color: bad })?.color, null, String(bad))
  }
})
