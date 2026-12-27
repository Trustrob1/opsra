import test from 'node:test'
import assert from 'node:assert/strict'
import { statement, headline } from './statement.js'

const r = { status: 'checked_in', unit_number: '201', nights: 3, check_in: '2026-12-10',
  nightly_rates: ['10', '11', '12'].map((d) => ({ date: `2026-12-${d}`, rate_kobo: 5000000 })) }
const f = { room_kobo: 15000000, entries: [
  { id: 'a', kind: 'extra', description: 'Food', amount_kobo: 1800000, created_at: '2026-12-10T20:14:00' },
  { id: 'v', kind: 'extra', description: 'Voided', amount_kobo: 999, created_at: '2026-12-10T21:00:00', voided_at: 'x' }],
  payments: [{ id: 'p', amount: 200000, method: 'bank_transfer', number: 'RCT-1', description: 'Advance for room 201', paid_at: '2026-12-10T14:05:00' }] }

test('slept nights are charged, later nights are set aside, and the last line is what is free', () => {
  const s = statement(r, f, '2026-12-11')
  assert.deepEqual(s.rows.map((x) => x.left), [20000000, 18200000, 13200000, 8200000])
  assert.deepEqual(s.ahead.map((x) => x.left), [3200000])
  assert.equal(s.rows[3].sub, undefined)          // the date says which night; no "Tonight" to misread
  assert.equal(s.rows[0].title, 'Advance · bank transfer')
})
test('before check-in tonight is still to come', () => {
  const s = statement({ ...r, status: 'confirmed' }, f, '2026-12-11')
  assert.equal(s.ahead.length, 2)
})
test('a refund lowers what is left; a cancelled booking charges no nights', () => {
  const s = statement({ ...r, status: 'cancelled' }, { ...f, entries: [{ id: 'x', kind: 'refund', description: 'back', amount_kobo: 500000, created_at: '2026-12-11T09:00:00' }] }, '2026-12-11')
  assert.deepEqual(s.rows.map((x) => x.left), [20000000, 19500000])
  assert.equal(s.ahead.length, 0)
})
test('the money box', () => {
  assert.equal(headline({ held_kobo: 5, balance_kobo: -5, left_kobo: 5 }, 'checked_out').tone, 'held')
  assert.equal(headline({ held_kobo: 0, balance_kobo: 5, left_kobo: 0 }, 'checked_in').tone, 'owing')
  assert.equal(headline({ held_kobo: 0, balance_kobo: -5, left_kobo: 9 }, 'checked_in').tone, 'left')
  assert.equal(headline({ held_kobo: 0, balance_kobo: 0, left_kobo: 0 }, 'checked_out').tone, 'paid')
})
