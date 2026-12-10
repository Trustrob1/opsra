import test from 'node:test'
import assert from 'node:assert/strict'
import { balanceOf, byPayment, byStay, byType, owingTotal, searchRows } from './bookingsLogic.js'

const rows = [
  { id: 'abcd1234-x', guest_name: 'Ada Obi', guest_phone: '0803', unit_number: '101', type_name: 'Standard', check_in: '2030-01-12', status: 'confirmed', balance_kobo: 500 },
  { id: 'b', guest_name: 'Ben', unit_number: '102', type_name: 'Suite', check_in: '2030-01-10', status: 'checked_in', balance_kobo: -200 },
  { id: 'c', guest_name: 'Cee', check_in: '2030-01-11', status: 'checked_out', balance_kobo: 0 },
  { id: 'd', guest_name: 'Dee', check_in: '2030-01-09', status: 'cancelled', balance_kobo: 900 },
  { id: 'e', guest_name: 'Eve', check_in: '2030-01-13', status: 'confirmed', balance_kobo: null },
]

test('what a balance means', () => {
  assert.deepEqual(rows.map((r) => balanceOf(r).kind), ['owes', 'left', 'paid', 'none', 'unknown'])
  assert.equal(balanceOf(rows[1]).kobo, 200)
  assert.equal(balanceOf({ status: 'no_show', balance_kobo: -50 }).kind, 'left')
})

test('payment, room type and money owed', () => {
  assert.deepEqual(byPayment(rows, 'owes').map((r) => r.guest_name), ['Ada Obi'])
  assert.deepEqual(byPayment(rows, 'paid').map((r) => r.guest_name), ['Cee'])
  assert.equal(byType(rows, 'Suite').length, 1)
  assert.equal(byType(rows, 'all').length, 5)
  assert.equal(owingTotal(rows), 500)
})

test('search looks at name, phone, room and reference', () => {
  for (const q of ['ada', '0803', '101', 'ABCD1234']) assert.equal(searchRows(rows, q)[0].guest_name, 'Ada Obi')
  assert.equal(searchRows(rows, '  ').length, 5)
})

test('sorting by stay, both ways', () => {
  assert.deepEqual(byStay(rows, 1).map((r) => r.guest_name), ['Dee', 'Ben', 'Cee', 'Ada Obi', 'Eve'])
  assert.equal(byStay(rows, -1)[0].guest_name, 'Eve')
})
