import test from 'node:test'
import assert from 'node:assert/strict'
import { qtyText, shownPlaces, cellFor, buildCompare, cellText, compareCsv, moneyShort } from './compareLogic.js'

const L = [{ id: 'a', name: 'Bar', is_active: true }, { id: 'b', name: 'Lounge', is_active: true }, { id: 'c', name: 'Old', is_active: false }]
const mk = (o) => ({ product_id: 'p1', title: 'Star beer', variant: '', sku: 'SB', category: 'Bar', low: false, locations: [], ...o })

test('units: grams and millilitres read as kg and L, pieces stay plain', () => {
  assert.equal(qtyText(600, 'g'), '600 g'); assert.equal(qtyText(2500, 'g'), '2.5 kg')
  assert.equal(qtyText(1000, 'ml'), '1 L'); assert.equal(qtyText(36, 'pcs'), '36'); assert.equal(qtyText(36), '36')
})
test('places: active ones by default, a switched-off one only while it holds stock, or the picked ones', () => {
  assert.deepEqual(shownPlaces(L, [], []).map((l) => l.id), ['a', 'b'])
  assert.deepEqual(shownPlaces(L, [mk({ locations: [{ location_id: 'c', on_hand: 4 }] })], []).map((l) => l.id), ['a', 'b', 'c'])
  assert.deepEqual(shownPlaces(L, [], ['b']).map((l) => l.id), ['b'])
})
test('cell: never held is none; zero is grey unless the product is low', () => {
  assert.equal(cellFor(mk(), L[0]).state, 'none')
  assert.equal(cellFor(mk({ locations: [{ location_id: 'a', available: 0, on_hand: 0 }] }), L[0]).state, 'zero')
  assert.equal(cellFor(mk({ low: true, locations: [{ location_id: 'a', available: 0, on_hand: 0 }] }), L[0]).state, 'out')
  assert.equal(cellFor(mk({ low: true, locations: [{ location_id: 'a', available: 3, on_hand: 3 }] }), L[0]).state, 'low')
})
test('cell: the place own low level wins when set', () => {
  const r = mk({ low: false, locations: [{ location_id: 'a', available: 4, on_hand: 4, reorder_level: 6 }] })
  assert.equal(cellFor(r, L[0]).state, 'low')
  const s = mk({ low: true, locations: [{ location_id: 'a', available: 9, on_hand: 9, reorder_level: 6 }] })
  assert.equal(cellFor(s, L[0]).state, 'ok')
})
test('table: totals, value line, missing cost and the filters', () => {
  const items = [
    mk({ cost_price: 100, locations: [{ location_id: 'a', available: 10, on_hand: 10 }, { location_id: 'b', available: 5, on_hand: 6 }] }),
    mk({ product_id: 'p2', title: 'Malt', sku: 'M', category: 'Bar', low: true, cost_price: null, locations: [{ location_id: 'a', available: 2, on_hand: 2 }] }),
    mk({ product_id: 'p3', title: 'Soap', category: 'Housekeeping', cost_price: 50, locations: [{ location_id: 'c', available: 7, on_hand: 7 }] }),
  ]
  const m = buildCompare(items, [L[0], L[1]])
  assert.equal(m.rows.length, 2); assert.equal(m.rows[0].total, 15)
  assert.deepEqual(m.valueByPlace, [1000, 600]); assert.equal(m.valueTotal, 1600); assert.equal(m.missingCost, 1)
  assert.deepEqual(buildCompare(items, [L[0], L[1]], { low: true }).rows.map((r) => r.item.title), ['Malt'])
  assert.deepEqual(buildCompare(items, [L[0], L[1]], { q: 'star' }).rows.map((r) => r.item.title), ['Star beer'])
  assert.equal(buildCompare(items, [L[0], L[1]], { category: 'Housekeeping' }).rows.length, 0)
})
test('table: a general business with no cost keys gets no value line', () => {
  const m = buildCompare([mk({ locations: [{ location_id: 'a', available: 1, on_hand: 1 }] })], [L[0]])
  assert.equal(m.canValue, false); assert.equal(m.anyCost, false)
})
test('text and csv', () => {
  const m = buildCompare([mk({ unit: 'g', cost_price: 2, locations: [{ location_id: 'a', available: 1500, on_hand: 1500 }] })], [L[0], L[1]])
  assert.equal(cellText(m.rows[0].cells[0], 'g', 'units'), '1.5 kg'); assert.equal(cellText(m.rows[0].cells[1], 'g', 'units'), '—')
  assert.equal(cellText(m.rows[0].cells[0], 'g', 'value'), '₦3k'); assert.equal(moneyShort(1820000), '₦1.82m')
  assert.equal(compareCsv(m, [L[0], L[1]], 'units').split('\r\n')[1], 'Star beer,One size,Bar,1500,,1500')
})
