import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchOptions } from './pickLogic.js'

const list = ['BIGI WATER SMALL', 'EVA WATER', 'HEINEKEN (B)', 'Water melon', 'Sweet bigi'].map((label) => ({ value: label, label }))
const got = (q) => matchOptions(list, q).map((o) => o.label)

test('matches typed characters, any case, best first', () => {
  assert.deepEqual(got('hein'), ['HEINEKEN (B)'])
  assert.deepEqual(got('water'), ['Water melon', 'BIGI WATER SMALL', 'EVA WATER'])
  assert.deepEqual(got('wat big'), ['BIGI WATER SMALL'])
  assert.deepEqual(got('neke'), ['HEINEKEN (B)'])
  assert.deepEqual(got('zzz'), [])
  assert.equal(got('  ').length, list.length)
})
