import test from 'node:test'
import assert from 'node:assert/strict'
import { findGuests, totalKobo, cleanService, kindOf } from './serviceDeskLogic.js'

test('find a guest by room or name', () => {
  const g = [{ room: '101', guest_name: 'Ada' }, { room: '204', guest_name: 'Bola' }]
  assert.equal(findGuests(g, '20')[0].guest_name, 'Bola')
  assert.equal(findGuests(g, 'ada')[0].room, '101')
  assert.equal(findGuests(g, '').length, 2)
})

test('total and clean', () => {
  const s = { price_mode: 'per_item', items: [{ name: 'Shirt', price_kobo: 50000 }] }
  assert.equal(totalKobo(s, { Shirt: 3 }), 150000)
  assert.deepEqual(cleanService({ name: 'Laundry', items: [{ name: 'Shirt', price: '1,500' }, { name: '', price: '' }] }).items, [{ name: 'Shirt', price_kobo: 150000 }])
  assert.match(cleanService({ name: 'Laundry', items: [{ name: 'Shirt', price: '' }] }).error, /enter a price for Shirt/)
  assert.equal(kindOf('Laundry'), 'laundry')
  assert.equal(kindOf('Car wash'), 'car_wash')
})
