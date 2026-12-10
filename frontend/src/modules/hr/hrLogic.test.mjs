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
