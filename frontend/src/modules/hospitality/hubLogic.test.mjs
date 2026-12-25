import test from 'node:test'
import assert from 'node:assert/strict'
import { hubRows, filterRows, columns, qtyText, samePrice } from './hubLogic.js'

const stock = [{ product_id: 'b', title: 'Beer', variant: '', on_hand: 4, locations: [{ location_id: 's', on_hand: 4 }] },
  { product_id: 'r', title: 'Rice', variant: '', on_hand: 2500, unit: 'g', locations: [] }]
const items = [{ product_id: 'b', kind: 'drink', unit: 'pcs', low_eff: 6 }, { product_id: 'r', kind: 'ingredient', unit: 'g', low_eff: null }]
const line = { product_id: 'b', unit: 'pcs', quantity: 1 }
const menus = [{ branch: 'One', items: [{ id: 'm1', name: 'Beer', recipe: [line], price_kobo: 100 }, { id: 'g', name: 'Snooker', outlet: 'games', recipe: [], price_kobo: 70000 }] },
  { branch: 'Two', items: [{ id: 'm2', name: 'Beer', recipe: [line], price_kobo: 120 }] }]

test('one row per item with its price in each branch, and games by price only', () => {
  const rows = hubRows(stock, items, menus)
  assert.deepEqual(rows.map((r) => r.name), ['Beer', 'Rice', 'Snooker'])
  assert.equal(rows[0].prices.length, 2)
  assert.equal(samePrice(rows[0].prices), false)
  assert.equal(rows[0].low, true)
  assert.equal(rows[1].low, false)
  assert.equal(filterRows(rows, 'low', '').length, 1)
  assert.equal(filterRows(rows, 'all', 'ric').length, 1)
})

test('columns and weights', () => {
  const locs = [{ id: 's', is_default: true }, { id: 'x' }, { id: 'off', is_active: false }]
  assert.deepEqual(columns(locs, hubRows(stock, items, [])).map((l) => l.id), ['s'])
  assert.equal(qtyText(2500, 'g'), '2.5 kg')
  assert.equal(qtyText(12, 'pcs'), '12')
})
