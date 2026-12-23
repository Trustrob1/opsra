import test from 'node:test'
import assert from 'node:assert/strict'
import { leaving, arriving, staying, floorsOf, SHOW_ALL_STAYING } from './todayLogic.js'

const r = (id, o = {}) => ({ id, status: 'confirmed', unit_number: id, balance_kobo: 0, check_in: '2026-12-10', check_out: '2026-12-11', ...o })
const board = (o = {}) => ({ date: '2026-12-10', arrivals: [], departures: [], staying: [], ...o })

test('overdue guests are pinned, longest overdue first; the rest go by room number', () => {
  const b = board({ departures: [r('110', { check_out: '2026-12-10' }), r('9', { check_out: '2026-12-10', balance_kobo: 5 }), r('300', { check_out: '2026-12-09' }), r('200', { check_out: '2026-12-05' })] })
  const c = leaving(b)
  assert.deepEqual(c.needs.map((x) => x.id), ['200', '300'])
  assert.deepEqual(c.rest.map((x) => x.id), ['9', '110'])
  assert.deepEqual(c.filters.map((f) => f[2]), [4, 2, 1, 3])
  assert.deepEqual(leaving(b, '', 'owing').rest.map((x) => x.id), ['9'])
})

test('late guests are left to the late list; blocked rooms are pinned', () => {
  const b = board({ arrivals: [r('1', { room_state: 'ready' }), r('2', { room_state: 'occupied' }), r('3', { room_state: 'cleaning' }), r('4', { check_in: '2026-12-09', room_state: 'ready' })] })
  const c = arriving(b, ['4'])
  assert.equal(c.count, 3)
  assert.equal(c.ready, 1)
  assert.deepEqual(c.needs.map((x) => x.id), ['2', '3'])
  assert.deepEqual(c.rest.map((x) => x.id), ['1'])
})

test('a group of two or more is one line, but a filter lists its rooms one by one', () => {
  const b = board({ arrivals: [r('1', { group_id: 'g', group_name: 'Delta Oil', room_state: 'ready' }), r('2', { group_id: 'g', room_state: 'occupied' }), r('3', { group_id: 'solo', room_state: 'ready' })] })
  const c = arriving(b)
  assert.equal(c.groups.length, 1)
  assert.equal(c.groups[0].name, 'Delta Oil')
  assert.deepEqual(c.groups[0].ready.map((x) => x.id), ['1'])
  assert.equal(c.groups[0].blocked, 1)
  assert.deepEqual(c.rest.map((x) => x.id), ['3'])
  const f = arriving(b, [], '', 'ready')
  assert.equal(f.groups.length, 0)
  assert.deepEqual(f.rest.map((x) => x.id), ['1', '3'])
})

test('a few staying guests are all listed; many show only who owes, biggest first', () => {
  const few = staying(board({ staying: [r('1'), r('2', { balance_kobo: 100 })] }))
  assert.equal(few.active, 'all')
  assert.deepEqual(few.rows.map((x) => x.id), ['2', '1'])
  const many = Array.from({ length: SHOW_ALL_STAYING + 3 }, (_, i) => r(String(i), { balance_kobo: i < 2 ? (i + 1) * 100 : 0 }))
  const m = staying(board({ staying: many }))
  assert.equal(m.active, 'owing')
  assert.deepEqual(m.rows.map((x) => x.id), ['1', '0'])
  assert.equal(m.hidden, SHOW_ALL_STAYING + 1)
  assert.equal(staying(board({ staying: many }), '', 'all').hidden, 0)
})

test('floors come from the rooms and narrow every column', () => {
  const b = board({ arrivals: [r('1', { floor: '2nd' })], departures: [r('2', { floor: '1st' })], staying: [r('3')] })
  assert.deepEqual(floorsOf(b), ['1st', '2nd'])
  assert.equal(arriving(b, [], '1st').count, 0)
  assert.equal(leaving(b, '1st').count, 1)
})

test('short stays have their own list and are not counted as leaving or staying', async () => {
  const { shortStays } = await import('./todayLogic.js')
  const h = (id, end_at) => ({ id, kind: 'hours', end_at, check_out: '2026-12-10' })
  const b = board({ departures: [h('a', '2026-12-10T22:00:00Z'), r('n')], staying: [h('b', '2026-12-10T20:00:00Z')] })
  assert.deepEqual(shortStays(b).map((x) => x.id), ['b', 'a'])
  assert.equal(leaving(b).count, 1)
  assert.equal(staying(b).count, 0)
})
