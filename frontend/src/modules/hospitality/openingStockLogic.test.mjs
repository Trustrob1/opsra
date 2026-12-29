import test from 'node:test'
import assert from 'node:assert/strict'
import { stockLines, saleLines, placePriceOf, boxValue, bigWeight, isBad, keyOf, priceOf } from './openingStockLogic.js'

const item = (id, unit, qty, places = ['front', 'lounge'], store = true) => ({ product_id: id, unit, sheet_qty: qty, places, store })
const B = [{ id: 'a', has_store: true, groups: [{ key: 'sell', items: [item('rothmans', 'pcs', '500'), item('water', 'pcs', '')] }] }]

test('the sheet number goes in the first place only; blank and 0 add nothing', () => {
  assert.equal(boxValue({}, B[0], B[0].groups[0].items[0], 'front'), '500')
  assert.equal(boxValue({}, B[0], B[0].groups[0].items[0], 'store'), '')
  assert.deepEqual(stockLines(B, {}), [{ property_id: 'a', product_id: 'rothmans', unit: 'pcs', counts: { front: '500' } }])
  assert.deepEqual(stockLines(B, { [keyOf('a', 'rothmans')]: { front: '0' } }), [])
  assert.deepEqual(stockLines(B, { [keyOf('a', 'water')]: { lounge: '12', store: '24' } }, { [keyOf('a', 'water')]: '150' })[1],
    { property_id: 'a', product_id: 'water', unit: 'pcs', counts: { lounge: '12', store: '24' }, cost: '150' })
})

test('with no place of its own, the sheet number goes in the store', () => {
  const b = [{ id: 'a', has_store: true, groups: [{ items: [item('soap', 'pcs', '4', [])] }] }]
  assert.deepEqual(stockLines(b, {})[0].counts, { store: '4' })
})

test('only typed prices and "not sold" are sent', () => {
  const sales = [{ product_id: 'w', price: '500', not_sold: false }, { product_id: 'r', price: '', not_sold: false }, { product_id: 'm', price: '', not_sold: false }]
  assert.deepEqual(saleLines(sales, {}), [])
  assert.deepEqual(saleLines(sales, { r: { price: '200' }, m: { not_sold: true } }), [{ product_id: 'r', price: '200' }, { product_id: 'm', not_sold: true }])
  assert.equal(priceOf(sales[0], {}), '500')
  assert.equal(priceOf(sales[1], { r: { not_sold: true } }), null)
})

test('words are refused, commas in thousands are fine, very big weights are questioned', () => {
  assert.equal(isBad('ten'), true)
  assert.equal(isBad('1,200'), false)
  assert.match(bigWeight('kg', '2,666'), /53 bags/)
  assert.equal(bigWeight('kg', '25'), '')
  assert.equal(bigWeight('pcs', '2666'), '')
})

test('a price typed for one place only is sent', () => {
  assert.deepEqual(saleLines([{ product_id: 'w', price: '500' }], { w: { places: { l: '800', m: '' } } }), [{ product_id: 'w', places: { l: '800' } }])
  assert.equal(placePriceOf({ product_id: 'w', places: { l: '700' } }, {}, 'l'), '700')
})

test('a count opened again sends only what was typed over, and an emptied box means none', async () => {
  const { editBranch, changeLines, stockLines } = await import('./openingStockLogic.js')
  const branch = editBranch({ id: 'b', name: 'Annex', groups: [], saved: [{ key: 'sell', places: [{ id: 'bar', name: 'Bar' }], items: [
    { product_id: 'p', name: 'Rothmans', unit: 'pcs', places: ['bar'], store: true, sheet_qty: '', saved: { bar: '23', store: '44' } }] }] })
  assert.deepEqual(changeLines([branch], {}), [])
  assert.deepEqual(changeLines([branch], { 'b:p': { bar: '25', store: '' } }), [{ property_id: 'b', product_id: 'p', unit: 'pcs', counts: { bar: '25', store: '0' } }])
  assert.deepEqual(stockLines([branch], { 'b:p': { bar: '25' } }), [])
})
