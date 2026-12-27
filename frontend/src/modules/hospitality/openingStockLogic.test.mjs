import test from 'node:test'
import assert from 'node:assert/strict'
import { stockLines, isBad, keyOf } from './openingStockLogic.js'

const B = [{ id: 'a', items: [{ product_id: 'rice', unit: 'kg', qty: '25' }, { product_id: 'towel', unit: 'pcs', qty: '' }] }]

test('the sheet number is kept unless it is changed; blank and 0 add nothing', () => {
  assert.deepEqual(stockLines(B, {}), [{ property_id: 'a', product_id: 'rice', qty: '25', unit: 'kg' }])
  assert.deepEqual(stockLines(B, { [keyOf('a', 'rice')]: { qty: '0' } }), [])
  assert.deepEqual(stockLines(B, { [keyOf('a', 'towel')]: { qty: '12', cost: '3200' } })[1], { property_id: 'a', product_id: 'towel', qty: '12', unit: 'pcs', cost: '3200' })
})

test('words are refused, commas in thousands are fine', () => {
  assert.equal(isBad('ten'), true)
  assert.equal(isBad('1,200'), false)
  assert.equal(isBad(''), false)
})
