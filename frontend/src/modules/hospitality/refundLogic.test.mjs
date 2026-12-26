import test from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_REFUND, refundBody, refundWhy } from './refundLogic.js'
import { isHidden } from './alertsLogic.js'

const full = { method: 'transfer', bank_name: 'GTBank', account_number: '012 345-6789', account_name: 'Sodiq Balogun' }

test('a bank transfer needs the bank, the number and the name', () => {
  assert.match(refundWhy(EMPTY_REFUND), /bank/)
  assert.match(refundWhy({ ...full, account_number: '12ab' }), /account number/)
  assert.match(refundWhy({ ...full, account_name: ' ' }), /name/)
  assert.equal(refundWhy(full), '')
  assert.equal(refundBody(full).account_number, '0123456789')
})

test('cash needs nothing and carries no account', () => {
  assert.equal(refundWhy({ ...EMPTY_REFUND, method: 'cash' }), '')
  assert.deepEqual(refundBody({ ...full, method: 'cash' }), { method: 'cash' })
})

test('a refund notice cannot be hidden', () => {
  const hidden = { k: { day: '2026-12-26', size: 10 } }
  assert.equal(isHidden({ key: 'k', size: 1, sticky: true }, hidden, '2026-12-26'), false)
  assert.equal(isHidden({ key: 'k', size: 1 }, hidden, '2026-12-26'), true)
})
