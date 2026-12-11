import test from 'node:test'
import assert from 'node:assert/strict'
import { clock, shiftHours, endsNextDay, initials, standing, personBody } from './hrLogic.js'

test('shift hours read the way people say them', () => {
  assert.equal(clock('00:00'), '12am')
  assert.equal(clock('12:30'), '12:30pm')
  assert.equal(shiftHours({ start: '07:00', end: '19:00' }), '7am – 7pm')
  assert.equal(shiftHours({ start: '07:00', end: '11:00', start2: '17:00', end2: '22:00' }), '7am – 11am, 5pm – 10pm')
  assert.equal(endsNextDay({ start: '19:00', end: '07:00' }), true)
  assert.equal(endsNextDay({ start: '07:00', end: '19:00' }), false)
})

test('names and standing', () => {
  assert.equal(initials('Kemi Adeyemi'), 'KA')
  assert.deepEqual(standing({ status: 'active' }), ['Working', 'ok'])
  assert.equal(standing({ status: 'left', leaving_reason: 'Resigned' })[0], 'Resigned')
})

test('blank fields are sent as null and the main branch is not repeated', () => {
  const b = personBody({ full_name: ' Ada ', phone: '', property_id: 'p1', other_property_ids: ['p1', 'p2'] })
  assert.equal(b.full_name, 'Ada')
  assert.equal(b.phone, null)
  assert.deepEqual(b.other_property_ids, ['p2'])
})

import { addDays, mondayOf, span, box, rosterText } from './hrLogic.js'

test('weeks and date ranges', () => {
  assert.equal(mondayOf('2026-12-10'), '2026-12-07')
  assert.equal(mondayOf('2026-12-13'), '2026-12-07')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(span('2026-12-22', '2026-12-24'), '22 – 24 Dec')
  assert.equal(span('2026-12-29', '2027-01-04'), '29 Dec – 4 Jan')
})

test('roster boxes and the text that gets shared', () => {
  assert.deepEqual(box({ kind: 'shift', name: 'Night', start: '19:00', end: '07:00' }), ['Night', '7p – 7a', 'night'])
  assert.equal(box({ kind: 'off' }, true)[0], 'Leave')
  const text = rosterText('Bar', { days: ['2026-12-14', 0, 0, 0, 0, 0, '2026-12-20'], people: [{ name: 'Kemi', cells: [{ day: '2026-12-14', cell: { kind: 'off' } }] }] })
  assert.match(text, /Bar roster, 14 – 20 Dec\n\nKemi: Mon 14 Off/)
})

import { dutyTag, shortTime } from './hrLogic.js'

test('attendance labels', () => {
  assert.equal(shortTime('19:04'), '7:04pm')
  assert.equal(shortTime(null), '—')
  assert.deepEqual(dutyTag({ state: 'late', late_min: 24 }), ['Late 24 min', 'warn'])
})
