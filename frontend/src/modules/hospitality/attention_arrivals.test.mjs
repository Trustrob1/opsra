import test from 'node:test'
import assert from 'node:assert/strict'
import { attention } from './attention.js'

test('a guest booked for today and not checked in stays on Home', () => {
  const d = { arrivals: [{ reservation_id: 'a', guest_name: 'Peter', room: 'Room 3', status: 'confirmed' }, { reservation_id: 'b', guest_name: 'Ada', status: 'checked_in' }] }
  const out = attention(d, (k) => k, (x) => x)
  assert.equal(out.length, 1)
  assert.equal(out[0].text, 'Peter is booked for today, not checked in.')
  assert.equal(out[0].sub, 'Room 3')
  assert.equal(out[0].sticky, true)
})
