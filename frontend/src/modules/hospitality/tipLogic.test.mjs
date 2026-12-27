import test from 'node:test'
import assert from 'node:assert/strict'
import { looksLikeDeposit, bookedPast } from './tipLogic.js'

test('an extra worded like a deposit is flagged, a discount or other extra is not', () => {
  assert.equal(looksLikeDeposit('extra', 'Caution fee'), true)
  assert.equal(looksLikeDeposit('extra', 'DEPOSIT'), true)
  assert.equal(looksLikeDeposit('discount', 'deposit'), false)
  assert.equal(looksLikeDeposit('extra', 'Laundry'), false)
})

test('only an in-house guest booked past today is warned about', () => {
  const r = { status: 'checked_in', check_out: '2026-12-29' }
  assert.equal(bookedPast(r, '2026-12-27'), '2026-12-29')
  assert.equal(bookedPast(r, '2026-12-29'), null)
  assert.equal(bookedPast({ ...r, open_ended: true }, '2026-12-27'), null)
  assert.equal(bookedPast({ ...r, kind: 'hours' }, '2026-12-27'), null)
  assert.equal(bookedPast({ ...r, status: 'confirmed' }, '2026-12-27'), null)
})
