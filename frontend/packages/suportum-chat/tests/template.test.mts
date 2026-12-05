import test from 'node:test'
import assert from 'node:assert/strict'
import { fillTemplate } from '../src/lib/template.ts'

test('fillTemplate inserta valores con simbolos de reemplazo sin interpretarlos', () => {
  assert.equal(fillTemplate('Nota "{title}"', { title: 'Bono $$50' }), 'Nota "Bono $$50"')
  assert.equal(fillTemplate('{a}', { a: "$& $` $'" }), "$& $` $'")
})

test('fillTemplate no vuelve a sustituir marcadores dentro de los valores', () => {
  assert.equal(fillTemplate('{name} {concept}', { name: '{concept}', concept: 'x' }), '{concept} x')
})

test('fillTemplate deja intactos los marcadores sin valor y repite los repetidos', () => {
  assert.equal(fillTemplate('{a} {b} {a}', { a: '1' }), '1 {b} 1')
})
