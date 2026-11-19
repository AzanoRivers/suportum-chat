import assert from 'node:assert/strict'
import { test } from 'node:test'
import { replaceById, upsertById } from '../src/lib/listOps.ts'

interface Item { id: string; v: number }

test('upsertById agrega al principio si no existe', () => {
  assert.deepEqual(upsertById<Item>([{ id: 'a', v: 1 }], { id: 'b', v: 2 }), [{ id: 'b', v: 2 }, { id: 'a', v: 1 }])
})

test('upsertById reemplaza si existe, sin duplicar', () => {
  const out = upsertById<Item>([{ id: 'a', v: 1 }, { id: 'b', v: 2 }], { id: 'a', v: 9 })
  assert.deepEqual(out, [{ id: 'a', v: 9 }, { id: 'b', v: 2 }])
})

test('replaceById ignora ids desconocidos', () => {
  assert.deepEqual(replaceById<Item>([{ id: 'a', v: 1 }], { id: 'z', v: 5 }), [{ id: 'a', v: 1 }])
  assert.deepEqual(replaceById<Item>([{ id: 'a', v: 1 }], { id: 'a', v: 5 }), [{ id: 'a', v: 5 }])
})
