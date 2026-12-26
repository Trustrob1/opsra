import test from 'node:test'
import assert from 'node:assert/strict'
import { coverage, daysWord } from './longStayLogic.js'

test('money buys paid nights and earns free ones', () => {
  assert.deepEqual(coverage(600000, 20000, 30, 3), { nights: 33, paid: 30, free: 3 })
  assert.deepEqual(coverage(580000, 20000, 30, 3), { nights: 29, paid: 29, free: 0 })
  assert.deepEqual(coverage(10000, 20000, 30, 3), { nights: 0, paid: 0, free: 0 })
})
test('days word', () => {
  assert.equal(daysWord(5), '5 days left')
  assert.equal(daysWord(-2), '2 days behind')
})
