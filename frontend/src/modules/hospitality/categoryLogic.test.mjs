import { test } from 'node:test'
import assert from 'node:assert/strict'
import { categoryNames, matchCategory } from './categoryLogic.js'

test('near-copies are one category, A to Z', () => {
  assert.deepEqual(categoryNames(['Food', 'food ', null, '', 'Extras', 'Rice  and pasta', 'rice and pasta']), ['Extras', 'Food', 'Rice  and pasta'])
})
test('a typed name that exists takes the existing spelling', () => {
  assert.equal(matchCategory(' FOOD ', ['Food', 'Extras']), 'Food')
  assert.equal(matchCategory('  Small   chops ', ['Food']), 'Small chops')
  assert.equal(matchCategory('', ['Food']), '')
})
