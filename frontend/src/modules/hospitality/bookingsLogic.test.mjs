import test from 'node:test'
import assert from 'node:assert/strict'
import { balanceOf, byPayment, byStay, byType, owingTotal, roomPinNote, searchRows, guestFrom } from './bookingsLogic.js'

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

// RES-UNIFY-1
import { byGroup, mergeReserved, needsYou, reservedPart, sectionsOf, pickState } from './bookingsLogic.js'
const mk = (o) => ({ id: o.id, guest_name: o.id, status: 'confirmed', check_in: '2030-02-01', balance_kobo: 0, group_id: null, ...o })
const rv = (id, state, extra = {}) => ({ id, state, needs_action: false, ...extra })
const base = [
  mk({ id: 'a', balance_kobo: 100 }), mk({ id: 'b', group_id: 'g1', balance_kobo: 100 }), mk({ id: 'c', group_id: 'g1' }),
  mk({ id: 'd', status: 'checked_in' }), mk({ id: 'e', status: 'cancelled' }), mk({ id: 'f', status: 'held', check_in: '2030-01-30' }),
]

test('booking group filter', () => {
  assert.equal(byGroup(base, 'any').length, 6)
  assert.deepEqual(byGroup(base, 'in').map((r) => r.id), ['b', 'c'])
  assert.deepEqual(byGroup(base, 'single').map((r) => r.id), ['a', 'd', 'e', 'f'])
})

test('Reserved info joins by id and a missing one stays null', () => {
  const rows = mergeReserved(base, [rv('a', 'overdue')])
  assert.equal(rows[0].rv.state, 'overdue')
  assert.equal(rows[1].rv, null)
})

test('needs you now: overdue, transfer claimed, or an ended group hold with money owing; never a room already in house', () => {
  const rows = mergeReserved(base, [rv('a', 'overdue'), rv('c', 'paid', { needs_action: true })])
  const ended = new Set(['g1'])
  assert.equal(needsYou(rows[0], ended), true)                 // overdue
  assert.equal(needsYou(rows[2], ended), true)                 // guest says paid
  assert.equal(needsYou(rows[1], ended), true)                 // group hold ended and it owes
  assert.equal(needsYou(rows[1], new Set()), false)
  assert.equal(needsYou(rows[3], ended), false)                // in house
  assert.equal(needsYou(mk({ id: 'z', group_id: 'g1', balance_kobo: 0 }), ended), false)   // paid room of an ended group
})

test('which part of Reserved a room sits in', () => {
  const ended = new Set()
  assert.equal(reservedPart(mk({ id: 'x', rv: rv('x', 'waiting') }), ended), 'hold')
  assert.equal(reservedPart(mk({ id: 'x', rv: rv('x', 'unpaid') }), ended), 'balance')
  assert.equal(reservedPart(mk({ id: 'x', rv: rv('x', 'paid') }), ended), 'paid')
  assert.equal(reservedPart(mk({ id: 'x', balance_kobo: 5 }), ended), 'balance')   // no Reserved info: fall back on the balance
  assert.equal(reservedPart(mk({ id: 'x' }), ended), 'paid')
})

test('sections by status keep a fixed order and drop empty ones', () => {
  const rows = mergeReserved(base, [rv('a', 'overdue'), rv('f', 'waiting')])
  const s = sectionsOf(rows, 'status', { ended: new Set() })
  assert.deepEqual(s.map((x) => x.key), ['needs', 'hold', 'balance', 'paid', 'house', 'off'])
  assert.deepEqual(s[0].rows.map((r) => r.id), ['a'])
})

test('sections by booking group: groups first, single bookings last, ended groups on top', () => {
  const groups = new Map([['g1', { id: 'g1', name: 'Okafor' }], ['g2', { id: 'g2', name: 'Bankers' }]])
  const rows = [...base, mk({ id: 'g', group_id: 'g2', check_in: '2030-01-01' })]
  const s = sectionsOf(rows, 'group', { groups, ended: new Set(['g1']) })
  assert.deepEqual(s.map((x) => x.key), ['g1', 'g2', 'single'])
  assert.equal(s[0].group.name, 'Okafor')
  assert.equal(sectionsOf(rows, 'group', { groups, ended: new Set() })[0].key, 'g2')      // earliest arrival first when none ended
  assert.equal(sectionsOf([mk({ id: 'q' })], 'group', {}).at(-1).key, 'single')
})

test('sections by arrival day and none', () => {
  const s = sectionsOf(base, 'day', { day: (d) => `D ${d}` })
  assert.deepEqual(s.map((x) => x.key), ['2030-01-30', '2030-02-01'])
  assert.equal(s[0].title, 'D 2030-01-30')
  assert.equal(sectionsOf(base, 'none')[0].rows.length, 6)
  assert.deepEqual(sectionsOf([], 'none'), [])
})

test('tick state of a section', () => {
  assert.equal(pickState(['a', 'b'], []), 'none')
  assert.equal(pickState(['a', 'b'], ['a']), 'some')
  assert.equal(pickState(['a', 'b'], ['b', 'a', 'z']), 'all')
})

// RES-UNIFY-2
import { summaryOf } from './bookingsLogic.js'
test('summary cards add up the rows shown, one set per status', () => {
  const r = [
    { id: '1', status: 'confirmed', nights: 2, total_kobo: 1000, balance_kobo: 400, rv: { id: '1', state: 'overdue' } },
    { id: '2', status: 'held', nights: 3, total_kobo: 2000, balance_kobo: 2000, rv: { id: '2', state: 'waiting' } },
    { id: '3', status: 'cancelled', nights: 4, total_kobo: 9000, balance_kobo: -500 },
    { id: '4', status: 'no_show', nights: 1, total_kobo: 700, balance_kobo: 0 },
  ]
  const ended = new Set()
  const all = summaryOf('all', r, ended)
  assert.deepEqual(all.map((c) => c[1]), [4, 5, 3000, 2400])           // cancelled and no-show nights and money never count
  assert.deepEqual(all[3].slice(3), ['bad', 'owes'])
  const res = summaryOf('waiting', r.slice(0, 2), ended)
  assert.deepEqual(res.map((c) => c[0]), ['Rooms reserved', 'Need you now', 'On hold', 'Still owed'])
  assert.deepEqual(res.map((c) => c[1]), [2, 1, 1, 2400])
  assert.equal(res[1][4], 'needs')
  const off = summaryOf('off', r.slice(2), ended)
  assert.deepEqual(off.map((c) => c[1]), [2, 1, 5, 500])               // freed nights count the cancelled ones; money left is what was paid
  assert.deepEqual(off[3].slice(3), ['good', 'left'])
  assert.deepEqual(summaryOf('house', [], ended).map((c) => c[1]), [0, 0, 0, 0])
  assert.equal(summaryOf('done', r, ended)[3][0], 'Left owing')
})

test('mergeReserved gives an in-house guest their waiting spending-money transfer', async () => {
  const { mergeReserved } = await import('./bookingsLogic.js')
  const out = mergeReserved([{ id: 'a', status: 'checked_in' }, { id: 'b', status: 'confirmed' }], [{ id: 'b', state: 'paid' }], [{ id: 'a', topup: true, needs_action: true }])
  assert.equal(out[0].rv.topup, true)
  assert.equal(out[1].rv.state, 'paid')
})

test('roomPinNote only speaks when a booking has no PIN and no email to send one to', () => {
  assert.match(roomPinNote('none'), /make one|make a PIN|Room PIN/)
  assert.equal(roomPinNote('sent'), '')
  assert.equal(roomPinNote('exists'), '')
  assert.equal(roomPinNote(undefined), '')
})

test('opens on today, then upcoming, then past newest first', async () => {
  const { byStay } = await import('./bookingsLogic.js')
  const rows = ['2026-12-02', '2026-12-30', '2026-12-23', '2026-12-10', '2026-12-24'].map((d) => ({ check_in: d, guest_name: d }))
  assert.deepEqual(byStay(rows, 0, '2026-12-23').map((r) => r.check_in.slice(8)), ['23', '24', '30', '10', '02'])
  assert.deepEqual(byStay(rows, 1).map((r) => r.check_in.slice(8)), ['02', '10', '23', '24', '30'])
})

test('a rebooking takes the guest, not a placeholder name', () => {
  assert.deepEqual(guestFrom({ guest_name: 'John', guest_phone: '0810', adults: 2, guest_id_type: 'NIN', guest_id_number: '1' }),
    { guest_name: 'John', guest_phone: '0810', guest_email: '', id_type: 'NIN', id_number: '1', adults: 2, children: 0 })
  assert.equal(guestFrom({ guest_name: 'Short-stay guest' }).guest_name, '')
})
