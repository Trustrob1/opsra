import test from 'node:test'
import assert from 'node:assert/strict'
import { myDaySlip, orderNotes, orderPlace, roomDetail } from './myDayLogic.js'

const order = { number: 21, table: '3', tag: 'Paid', methods: ['cash'], received_by: ['Faith'], total_kobo: 300000, discount_kobo: 0, charges_kobo: 0,
  lines: [{ quantity: 3, name: 'Trophy <big>', total_kobo: 300000 }] }

test('words', () => {
  assert.equal(orderPlace(order), 'Table 3')
  assert.equal(roomDetail({ kind: 'night', nights: 2, methods: ['bank_transfer'] }), '2 nights · Transfer')
  assert.deepEqual(orderNotes(order), ['Paid by Cash · received by Faith'])
  assert.deepEqual(orderNotes({ tag: 'Cancelled', void_reason: 'test' }), ['Cancelled: test'])
})

test('slip lists every item and escapes names', () => {
  const html = myDaySlip({ day: '2026-12-26', name: 'Faith', by_method: [{ method: 'cash', kobo: 300000 }], collected_kobo: 300000,
    given_back_kobo: 0, on_room_bill_kobo: 0, rooms: [], orders: [order], orders_total_kobo: 300000, games: [], services: [], other: [] }, 'Feel Good Homes', 58)
  assert.match(html, /3 Trophy &lt;big&gt;/)
  assert.match(html, /58mm/)
  assert.doesNotMatch(html, /ROOMS/)
})
