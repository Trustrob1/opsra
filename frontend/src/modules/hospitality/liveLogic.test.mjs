import test from 'node:test'
import assert from 'node:assert/strict'
import { waitText, whereText, itemsText, placesText, shown, newlyLate, lateIds, tiles } from './liveLogic.js'

const o = (id, stage, extra = {}) => ({ order_id: id, number: `N${id}`, stage, late: false, table_name: null, room_number: null, guest_name: null, taken_by: 'Ada', places: ['kitchen'],
  lines: [{ name: 'Jollof rice', quantity: 2, status: 'preparing' }, { name: 'Salad', quantity: 1, status: 'served' }], ...extra })

test('wait reads in minutes, then hours', () => {
  assert.equal(waitText(0), '0 min'); assert.equal(waitText(18), '18 min'); assert.equal(waitText(65), '1 h 5 min')
})
test('where an order goes', () => {
  assert.equal(whereText(o(1, 'ready', { table_name: '4' })), 'Table 4')
  assert.equal(whereText(o(1, 'ready', { room_number: '12' })), 'Room 12')
  assert.equal(whereText(o(1, 'ready', { outlet: 'bar' }), { bar: 'Bar' }), 'Bar')
})
test('items still to serve leave out served ones', () => { assert.equal(itemsText(o(1, 'preparing')), '2 Jollof rice') })
test('places read as words', () => { assert.equal(placesText(o(1, 'ready', { places: ['bar', 'kitchen'] })), 'Bar + Kitchen') })
test('stage and search narrow the list', () => {
  const list = [o(1, 'ready', { table_name: '4' }), o(2, 'preparing', { guest_name: 'Obi' }), o(3, 'ready', { room_number: '12' })]
  assert.deepEqual(shown(list, '', '').map((x) => x.order_id), [1, 2, 3])
  assert.deepEqual(shown(list, 'ready', '').map((x) => x.order_id), [1, 3])
  assert.deepEqual(shown(list, '', ' obi ').map((x) => x.order_id), [2])
  assert.deepEqual(shown(list, '', 'jollof').length, 3)
  assert.deepEqual(shown(list, 'preparing', '12'), [])
})
test('a sound only for orders that just went late, never on the first look', () => {
  const a = o(1, 'ready', { late: true }); const b = o(2, 'ready', { late: false })
  assert.deepEqual(newlyLate(null, [a, b]), [])
  assert.deepEqual(newlyLate(lateIds([a, b]), [a, b]), [])
  assert.deepEqual(newlyLate(lateIds([b]), [a, b]), [1])
})
test('tiles follow the counts', () => {
  const t = tiles({ live: 9, in_kitchen: 4, preparing: 3, ready: 2, late: 2, average_wait: 65 })
  assert.deepEqual(t.map((x) => x[0]), ['Live now', 'In kitchen', 'Preparing', 'Ready', 'Late', 'Average wait'])
  assert.equal(t[5][1], '1 h 5 min'); assert.equal(t[4][2], 'late')
})
