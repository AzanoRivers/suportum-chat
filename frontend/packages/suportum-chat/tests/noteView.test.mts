// Vista de las notas (f32): busqueda, color, orden, colores presentes, reglas de arrastre, orden global tras reordenar una
// pagina y el store de vista.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  COLOR_ALL,
  COLOR_NONE,
  appliedNoteFilterCount,
  canReorderNotes,
  colorChoices,
  colorsPresent,
  filterNotes,
  noteCounter,
  type NoteColorFilter,
  normalizeColorFilter,
  reorderWithinPage,
  sortNotes,
} from '../src/lib/noteView.ts'
import { COLOR_FAMILIES } from '../src/lib/noteColor.ts'
import { clampPage, pageCount, sliceAt } from '../src/lib/pagination.ts'
import { useNoteViewStore } from '../src/store/noteViewStore.ts'
import type { Note } from '../src/lib/notes.ts'

let n = 0
function note(title: string, over: Partial<Note> = {}): Note {
  n++
  return { id: `n${n}`, title, body: '', position: n, color: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '', ...over }
}

const RED = '#ef4444'
const BLUE = '#3b82f6'

test('busqueda en titulo y contenido, sin acentos ni mayusculas, todas las palabras', () => {
  const list = [
    note('Reunión de equipo', { body: 'Llevar CAFÉ' }),
    note('Compras', { body: 'leche y pan' }),
    note('Ideas'),
  ]
  const f = (search: string) => filterNotes(list, { search, color: COLOR_ALL }).map((x) => x.title)
  assert.deepEqual(f('reunion'), ['Reunión de equipo'])
  assert.deepEqual(f('CAFE'), ['Reunión de equipo'])
  assert.deepEqual(f('pan leche'), ['Compras'])
  assert.deepEqual(f('pan cafe'), [])
  assert.deepEqual(f('  '), ['Reunión de equipo', 'Compras', 'Ideas'])
})

test('sin filtros devuelve la misma lista y no muta la entrada', () => {
  const list = [note('a'), note('b')]
  assert.equal(filterNotes(list, { search: '', color: COLOR_ALL }), list)
  filterNotes(list, { search: 'a', color: 'red' })
  assert.equal(list.length, 2)
})

test('filtro de color por familia: cualquier tono, sin color y combinado con la busqueda', () => {
  const list = [
    note('uno', { color: RED }),
    note('dos', { color: BLUE }),
    note('tres'),
    note('uno rojo', { color: '#b91c1c' }),
    note('sol', { color: '#facc15' }),
    note('limon', { color: '#FFF59D' }),
  ]
  const titles = (search: string, color: NoteColorFilter) => filterNotes(list, { search, color }).map((x) => x.title)
  assert.deepEqual(titles('', 'red'), ['uno', 'uno rojo'])
  assert.deepEqual(titles('', 'yellow'), ['sol', 'limon'])
  assert.deepEqual(titles('', COLOR_NONE), ['tres'])
  assert.deepEqual(titles('rojo', 'red'), ['uno rojo'])
  assert.deepEqual(titles('rojo', 'blue'), [])
  assert.deepEqual(titles('', 'green'), [])
})

test('normalizeColorFilter acepta all, none y familias; un hex u otro valor cae a all', () => {
  assert.equal(normalizeColorFilter('none'), COLOR_NONE)
  assert.equal(normalizeColorFilter('yellow'), 'yellow')
  for (const family of COLOR_FAMILIES) assert.equal(normalizeColorFilter(family), family)
  assert.equal(normalizeColorFilter('#EF4444'), COLOR_ALL)
  assert.equal(normalizeColorFilter('#ef4444'), COLOR_ALL)
  assert.equal(normalizeColorFilter('Red'), COLOR_ALL)
  assert.equal(normalizeColorFilter(null), COLOR_ALL)
})

test('familias presentes: contador por familia, orden fijo y contador de notas sin color', () => {
  const list = [
    note('a', { color: BLUE }),
    note('b', { color: RED }),
    note('c', { color: '#1e3a8a' }),
    note('d', { color: '#ffff00' }),
  ]
  assert.deepEqual(colorsPresent(list), {
    families: [
      { family: 'red', count: 1 },
      { family: 'yellow', count: 1 },
      { family: 'blue', count: 2 },
    ],
    uncolored: 0,
  })
  assert.equal(colorsPresent([...list, note('e'), note('f')]).uncolored, 2)
  assert.deepEqual(colorsPresent([]), { families: [], uncolored: 0 })
})

test('colorChoices conserva la familia elegida sin notas con contador 0 y muestra Sin color si esta elegido', () => {
  const list = [note('a', { color: BLUE })]
  assert.deepEqual(colorChoices(list, 'red').families, [
    { family: 'red', count: 0 },
    { family: 'blue', count: 1 },
  ])
  assert.equal(colorChoices(list, COLOR_NONE).showUncolored, true)
  assert.equal(colorChoices(list, COLOR_ALL).showUncolored, false)
  assert.deepEqual(colorChoices(list, COLOR_ALL).families, [{ family: 'blue', count: 1 }])
  assert.equal(colorChoices([note('x')], COLOR_ALL).showUncolored, true)
})

test('orden: manual conserva, recientes, antiguas y titulo A-Z (sin acentos), estable', () => {
  const a = note('beta', { createdAt: '2026-03-01T00:00:00Z' })
  const b = note('Álamo', { createdAt: '2026-01-01T00:00:00Z' })
  const c = note('alfa', { createdAt: '2026-02-01T00:00:00Z' })
  const d = note('alfa', { createdAt: '2026-02-01T00:00:00Z' })
  const list = [a, b, c, d]
  const ids = (sort: Parameters<typeof sortNotes>[1]) => sortNotes(list, sort).map((x) => x.id)
  assert.deepEqual(ids('manual'), [a.id, b.id, c.id, d.id])
  assert.deepEqual(ids('newest'), [a.id, c.id, d.id, b.id])
  assert.deepEqual(ids('oldest'), [b.id, c.id, d.id, a.id])
  assert.deepEqual(ids('title'), [b.id, c.id, d.id, a.id])
  assert.deepEqual(list.map((x) => x.id), [a.id, b.id, c.id, d.id])
})

test('orden: una fecha invalida no rompe nada', () => {
  const a = note('a', { createdAt: 'basura' })
  const b = note('b', { createdAt: '2026-01-01T00:00:00Z' })
  assert.equal(sortNotes([a, b], 'newest').length, 2)
})

test('paginacion de las notas filtradas: tamanos, ultima pagina y acotado', () => {
  const list = Array.from({ length: 45 }, (_, i) => note(`t${i}`))
  assert.equal(pageCount(list.length, 20), 3)
  assert.equal(sliceAt(list, 1, 20).length, 20)
  assert.equal(sliceAt(list, 3, 20).length, 5)
  assert.equal(sliceAt(list, 2, 40).length, 5)
  assert.equal(sliceAt(list, 1, 60).length, 45)
  assert.equal(sliceAt(list, 9, 20).length, 5)
  assert.equal(clampPage(9, filterNotes(list, { search: 't4', color: COLOR_ALL }).length, 20), 1)
})

test('arrastre: solo con orden manual, sin busqueda y sin color', () => {
  assert.equal(canReorderNotes({ search: '', color: COLOR_ALL, sort: 'manual' }), true)
  assert.equal(canReorderNotes({ search: '  ', color: COLOR_ALL, sort: 'manual' }), true)
  assert.equal(canReorderNotes({ search: 'a', color: COLOR_ALL, sort: 'manual' }), false)
  assert.equal(canReorderNotes({ search: '', color: 'red', sort: 'manual' }), false)
  assert.equal(canReorderNotes({ search: '', color: COLOR_NONE, sort: 'manual' }), false)
  assert.equal(canReorderNotes({ search: '', color: COLOR_ALL, sort: 'title' }), false)
})

test('filtros aplicados: busqueda, color y orden distinto al manual', () => {
  assert.equal(appliedNoteFilterCount({ search: '', color: COLOR_ALL, sort: 'manual' }), 0)
  assert.equal(appliedNoteFilterCount({ search: 'x', color: 'red', sort: 'newest' }), 3)
  assert.equal(appliedNoteFilterCount({ search: ' ', color: COLOR_NONE, sort: 'manual' }), 1)
})

test('orden global tras reordenar dentro de una pagina: solo se mueven las notas de esa pagina', () => {
  const all = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  // pagina 1 de tamano 3: a b c
  assert.deepEqual(reorderWithinPage(all, 1, 3, 0, 2), ['b', 'c', 'a', 'd', 'e', 'f', 'g'])
  // pagina 2: d e f
  assert.deepEqual(reorderWithinPage(all, 2, 3, 2, 0), ['a', 'b', 'c', 'f', 'd', 'e', 'g'])
  // ultima pagina con una sola nota: nada que mover
  assert.equal(reorderWithinPage(all, 3, 3, 0, 0), null)
  assert.equal(reorderWithinPage(all, 3, 3, 0, 5), null)
  // destino fuera de la pagina se acota al borde de la pagina
  assert.deepEqual(reorderWithinPage(all, 1, 3, 0, 9), ['b', 'c', 'a', 'd', 'e', 'f', 'g'])
  assert.deepEqual(reorderWithinPage(all, 2, 3, 1, -4), ['a', 'b', 'c', 'e', 'd', 'f', 'g'])
})

test('orden global: sin cambio, fuera de rango y sin mutar la entrada', () => {
  const all = ['a', 'b', 'c', 'd']
  assert.equal(reorderWithinPage(all, 1, 2, 1, 1), null)
  assert.equal(reorderWithinPage(all, 1, 2, 5, 0), null)
  assert.equal(reorderWithinPage(all, 1, 2, -1, 0), null)
  assert.equal(reorderWithinPage(all, 9, 2, 0, 1), null)
  assert.equal(reorderWithinPage([], 1, 2, 0, 1), null)
  reorderWithinPage(all, 1, 2, 0, 1)
  assert.deepEqual(all, ['a', 'b', 'c', 'd'])
})

test('orden global: cada pagina conserva el mismo conjunto de notas', () => {
  const all = Array.from({ length: 50 }, (_, i) => `n${i}`)
  const next = reorderWithinPage(all, 2, 20, 3, 15)
  assert.ok(next)
  assert.deepEqual(next.slice(0, 20), all.slice(0, 20))
  assert.deepEqual(next.slice(40), all.slice(40))
  assert.deepEqual([...next.slice(20, 40)].sort(), [...all.slice(20, 40)].sort())
  assert.equal(next[35], all[23])
})

// ── Store de la vista ──────────────────────────────────────────────

const store = () => useNoteViewStore.getState()
beforeEach(() => store().reset())

test('store: defectos, mi orden, pagina 1, tamano 20, panel cerrado', () => {
  assert.deepEqual(
    [store().search, store().color, store().sort, store().page, store().pageSize, store().filtersOpen],
    ['', COLOR_ALL, 'manual', 1, 20, false],
  )
})

test('store: cambiar busqueda, color u orden vuelve a la pagina 1 y sube el contador solo si cambia algo', () => {
  store().setPage(3)
  store().setSearch('hola')
  assert.equal(store().page, 1)
  const token = store().viewChange
  store().setSearch('HOLA')
  assert.equal(store().viewChange, token)
  store().setPage(2)
  store().setColor('red')
  assert.equal(store().page, 1)
  assert.equal(store().color, 'red')
  store().setPage(2)
  store().setSort('title')
  assert.equal(store().page, 1)
  const before = store().viewChange
  store().setSort('title')
  assert.equal(store().viewChange, before)
})

test('store: un hex guardado como filtro cae a all', () => {
  store().setColor('red')
  store().setColor('#ef4444' as NoteColorFilter)
  assert.equal(store().color, COLOR_ALL)
})

test('store: cambiar el tamano vuelve a la pagina 1 y un tamano invalido cae a 20', () => {
  store().setPage(4)
  store().setPageSize(40)
  assert.deepEqual([store().pageSize, store().page], [40, 1])
  store().setPageSize(7)
  assert.equal(store().pageSize, 20)
})

test('store: limpiar filtros vuelve a mi orden sin tocar el tamano ni el panel; reset lo deja todo de fabrica', () => {
  store().setPageSize(60)
  store().toggleFilters()
  store().setSearch('x')
  store().setColor('blue')
  store().setSort('oldest')
  store().resetFilters()
  assert.deepEqual([store().search, store().color, store().sort, store().page], ['', COLOR_ALL, 'manual', 1])
  assert.deepEqual([store().pageSize, store().filtersOpen], [60, true])
  store().reset()
  assert.deepEqual([store().pageSize, store().filtersOpen], [20, false])
})

test('noteCounter: sin busqueda ni color muestra el cupo, con alguno muestra filtradas sobre el total', () => {
  assert.deepEqual(noteCounter({ search: '', color: COLOR_ALL }, 12, 12, 200), { mode: 'quota', n: 12, of: 200 })
  assert.deepEqual(noteCounter({ search: '   ', color: COLOR_ALL }, 12, 12, 200), { mode: 'quota', n: 12, of: 200 })
  assert.deepEqual(noteCounter({ search: 'abc', color: COLOR_ALL }, 3, 12, 200), { mode: 'filtered', n: 3, of: 12 })
  assert.deepEqual(noteCounter({ search: '', color: COLOR_NONE }, 0, 12, 200), { mode: 'filtered', n: 0, of: 12 })
  assert.deepEqual(noteCounter({ search: '', color: 'red' as NoteColorFilter }, 2, 12, 200), { mode: 'filtered', n: 2, of: 12 })
  assert.deepEqual(noteCounter({ search: '', color: 'basura' as NoteColorFilter }, 12, 12, 200), { mode: 'quota', n: 12, of: 200 })
})
