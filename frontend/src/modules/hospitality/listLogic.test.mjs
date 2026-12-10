import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pageList, stockShown, costShown, lowShown } from './listLogic.js'

test('page numbers keep the ends and the neighbours', () => {
  assert.deepEqual(pageList(1, 1), [1])
  assert.deepEqual(pageList(1, 4), [1, 2, 3, 4])
  assert.deepEqual(pageList(1, 52), [1, 2, 3, null, 52])
  assert.deepEqual(pageList(26, 52), [1, null, 25, 26, 27, null, 52])
  assert.deepEqual(pageList(52, 52), [1, null, 50, 51, 52])
})

test('stock list filters, searches and sorts', () => {
  const items = [{ label: 'Rice', kind: 'ingredient', low: false, value: 90 }, { label: 'Star beer', kind: 'drink', low: true, value: 10 },
    { label: 'Chicken', kind: 'ingredient', low: false, value: 20 }, { label: 'Soap', kind: 'consumable' }]
  const names = (...a) => stockShown(items, ...a).map((i) => i.label)
  assert.deepEqual(names('all', '', 'name'), ['Chicken', 'Rice', 'Star beer'])
  assert.deepEqual(names('low', '', 'name'), ['Star beer'])
  assert.deepEqual(names('ingredient', 'ri', 'name'), ['Rice'])
  assert.deepEqual(names('all', '', 'low'), ['Star beer', 'Chicken', 'Rice'])
  assert.deepEqual(names('all', '', 'worth'), ['Rice', 'Chicken', 'Star beer'])
})

test('cost and low level are shown in everyday units', () => {
  assert.deepEqual(costShown({ unit: 'g', cost_each: 1.5 }), [1500, 'kg'])
  assert.deepEqual(costShown({ unit: 'pcs', cost_each: 700 }), [700, ''])
  assert.equal(costShown({ unit: 'pcs', cost_each: null }), null)
  assert.deepEqual(lowShown(2500, 'g'), ['2.5', 'kg'])
  assert.deepEqual(lowShown(500, 'ml'), ['500', 'ml'])
  assert.deepEqual(lowShown(null, 'pcs'), ['', 'pcs'])
})
