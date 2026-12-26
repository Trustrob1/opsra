import test from 'node:test'
import assert from 'node:assert/strict'
import { dueFor, split, wayIssue, wayBody, readyToLeave, EMPTY_WAY } from './cautionLogic.js'

test('amount by rule', () => {
  assert.equal(dueFor({ enabled: false, night_kobo: 5 }, 'a'), 0)
  assert.equal(dueFor({ enabled: true, mode: 'flat', night_kobo: 5, hours_kobo: 2 }, 'a', true), 2)
  assert.equal(dueFor({ enabled: true, mode: 'by_type', night_kobo: 5, by_type: { a: { night_kobo: 9 } } }, 'a'), 9)
  assert.equal(dueFor({ enabled: true, mode: 'by_type', by_type: {} }, 'b'), 0)
})

test('the bill only comes out when agreed', () => {
  assert.deepEqual(split(20, 5, false), { toBill: 0, back: 20 })
  assert.deepEqual(split(20, 5, true), { toBill: 5, back: 15 })
  assert.deepEqual(split(4, 9, true), { toBill: 4, back: 0 })
})

test('how it is paid', () => {
  const accts = [{ id: '1', kind: 'pos' }, { id: '2', kind: 'pos' }, { id: '3', kind: 'bank' }]
  assert.ok(wayIssue(EMPTY_WAY, accts))
  assert.ok(wayIssue({ method: 'pos', account: '' }, accts))
  assert.equal(wayIssue({ method: 'bank_transfer', account: '' }, accts), '')
  assert.equal(wayBody({ method: 'bank_transfer', account: '' }, accts).payment_account_id, '3')
})

test('room check before leaving', () => {
  assert.equal(readyToLeave(null), true)
  assert.equal(readyToLeave({ status: 'held', check_status: 'asked' }), false)
  assert.equal(readyToLeave({ status: 'held', check_status: 'approved' }), true)
})
