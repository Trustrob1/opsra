import test from 'node:test'
import assert from 'node:assert/strict'
import { countRooms, roomsFrom, canAddMore, dueFor, totalFor, splitContact, guestsPerRoom, buildHold, roomState } from './stayGroupLogic.js'

const types = [
  { id: 'd', name: 'Deluxe', available: true, left: 2, max_guests: 2, total_kobo: 28500000, deposit_kobo: 14250000 },
  { id: 's', name: 'Suite', available: true, left: 1, max_guests: 3, total_kobo: 54000000, deposit_kobo: 27000000 },
  { id: 'x', name: 'Standard', available: false, left: 0, max_guests: 2, total_kobo: 1, deposit_kobo: 1 },
]

test('rooms are listed in type order and counted', () => {
  const qty = { s: 1, d: 2 }
  assert.equal(countRooms(qty), 3)
  assert.deepEqual(roomsFrom(types, qty).map((r) => r.type.id), ['d', 'd', 's'])
  assert.equal(countRooms(null), 0)
})

test('the stepper stops at what is left, at the hotel limit and at sold out', () => {
  assert.equal(canAddMore(types, { d: 1 }, types[0], 5), true)
  assert.equal(canAddMore(types, { d: 2 }, types[0], 5), false)
  assert.equal(canAddMore(types, { d: 1, s: 1 }, types[1], 2), false)
  assert.equal(canAddMore(types, {}, types[2], 5), false)
})

test('deposit and full amounts add up per room', () => {
  const rooms = roomsFrom(types, { d: 2, s: 1 })
  assert.equal(totalFor(rooms), 28500000 * 2 + 54000000)
  assert.equal(dueFor(rooms, 'full'), totalFor(rooms))
  assert.equal(dueFor(rooms, 'deposit'), 14250000 * 2 + 27000000)
})

test('one box takes a phone number or an email', () => {
  assert.deepEqual(splitContact(' 0803 111 2222 '), { guest_phone: '0803 111 2222' })
  assert.deepEqual(splitContact('a@b.com'), { guest_email: 'a@b.com' })
  assert.deepEqual(splitContact(''), {})
})

test('guests are shared across rooms and kept inside what a room sleeps', () => {
  const rooms = roomsFrom(types, { d: 2, s: 1 })
  assert.deepEqual(guestsPerRoom(rooms, 4, 0).map((g) => g.adults), [2, 2, 2])
  assert.deepEqual(guestsPerRoom(rooms, 1, 0).map((g) => g.adults), [1, 1, 1])
  assert.deepEqual(guestsPerRoom(roomsFrom(types, { d: 1 }), 9, 0).map((g) => g.adults), [2])
})

test('the hold body names each room, and contacts only count when each guest pays', () => {
  const rooms = roomsFrom(types, { d: 2 })
  const base = { rooms, names: ['Chioma', ' '], contacts: ['0803', 'x@y.com'], adults: 2, children: 0, check_in: '2026-12-18', check_out: '2026-12-21', name: ' Ada ', phone: '1', email: 'a@b.c', pay: 'deposit', method: 'bank_transfer' }
  const booker = buildHold({ ...base, who_pays: 'booker' })
  assert.equal(booker.rooms[0].guest_name, 'Chioma')
  assert.equal(booker.rooms[1].guest_name, undefined)
  assert.equal(booker.rooms[0].guest_phone, undefined)
  assert.equal(booker.name, 'Ada')
  const guests = buildHold({ ...base, who_pays: 'guests' })
  assert.equal(guests.rooms[0].guest_phone, '0803')
  assert.equal(guests.rooms[1].guest_email, 'x@y.com')
})

test('room states read in plain words', () => {
  assert.equal(roomState({ status: 'confirmed' }).text, 'Paid')
  assert.equal(roomState({ status: 'held', payment: { claimed: true } }).text, 'Says paid, hotel checking')
  assert.equal(roomState({ status: 'held', payment: { status: 'pending' } }).text, 'Waiting for payment')
  assert.equal(roomState({ status: 'cancelled' }).text, 'Removed')
})
