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
test('the caution deposit shows as paid in with its payment, then set aside', () => {
  const s = statement(r, f, '2026-12-11', { ledger_kobo: 1000000, receipt_id: 'p', method: 'bank_transfer' })
  assert.equal(s.rows[0].paid, 21000000)
  assert.equal(s.rows.find((x) => x.key === 'dep-held').charge, 1000000)
  assert.equal(s.rows[s.rows.length - 1].left, 8200000)          // the money left is unchanged
  const own = statement(r, f, '2026-12-11', { ledger_kobo: 1000000, method: 'cash', received_at: '2026-12-10T18:00:00' })
  assert.equal(own.rows.find((x) => x.key === 'dep-in').paid, 1000000)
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
test('two deposits on a joined stay each show with their own payment', () => {
  const two = { ledger_kobo: 2000000, receipt_id: 'p', parts: [{ ledger_kobo: 1000000, receipt_id: 'p' }, { ledger_kobo: 1000000, method: 'cash', received_at: '2026-12-10T18:00:00' }] }
  const s = statement(r, f, '2026-12-11', two)
  assert.equal(s.rows.filter((x) => String(x.key).startsWith('dep-held')).length, 2)
  assert.equal(s.rows[0].paid, 21000000)
  assert.equal(s.rows[s.rows.length - 1].left, 8200000)
})
