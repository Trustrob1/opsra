import test from 'node:test'
import assert from 'node:assert/strict'
import { ageOf, countCharge, groupRooms, shortItems, stockPlan, stockState } from './hkLogic.js'

const room = (number, qty, guest = null) => ({
  number, guest_name: guest, stocked: qty !== null, needs_restock: qty === null || qty[0] < 2 || qty[1] < 2,
  items: [{ product_id: 'c', label: 'Coca-Cola', par: 2, qty: qty && qty[0] }, { product_id: 'h', label: 'Heineken', par: 2, qty: qty && qty[1] }],
})

test('how long a problem has been open, red after three days', () => {
  const now = Date.parse('2026-12-10T12:00:00Z')
  assert.deepEqual(ageOf('2026-12-10T11:40:00Z', now), { text: 'Just now', old: false })
  assert.deepEqual(ageOf('2026-12-10T07:00:00Z', now), { text: '5 hours', old: false })
  assert.deepEqual(ageOf('2026-12-07T11:00:00Z', now), { text: '3 days', old: false })
  assert.deepEqual(ageOf('2026-12-02T09:00:00Z', now), { text: '8 days', old: true })
})

test('rooms are grouped in working order', () => {
  const rooms = [room('B2', [2, 2], 'Test'), room('101', null, 'Ada'), room('102', null), room('B1', [1, 2])]
  assert.deepEqual(groupRooms(rooms).map(([k, , l]) => [k, l.map((r) => r.number)]), [['short', ['B1']], ['guest', ['101']], ['empty', ['102']], ['full', ['B2']]])
  assert.equal(stockState(rooms[3]), 'short')
  assert.deepEqual(shortItems(rooms[3]), ['1 Coca-Cola'])
})

test('stocking all rooms fills only what the bar can, guests first', () => {
  const rooms = [room('102', null), room('103', null), room('101', null, 'Ada')]
  const plan = stockPlan(rooms, [{ product_id: 'c', label: 'Coca-Cola', in_bar: 10 }, { product_id: 'h', label: 'Heineken', in_bar: 5 }])
  assert.equal(plan.todo.length, 3)
  assert.deepEqual(plan.fill.map((r) => r.number), ['101', '102'])
  assert.deepEqual(plan.lines.map((l) => [l.needed, l.short]), [[6, false], [6, true]])
})

test('the charge shown before a count is saved', () => {
  assert.equal(countCharge(room('B2', [2, 2]), { c: 1 }, { c: 50000, h: 500000 }), 50000)
  assert.equal(countCharge(room('B2', [2, 2]), {}, { c: 50000 }), 0)
})
