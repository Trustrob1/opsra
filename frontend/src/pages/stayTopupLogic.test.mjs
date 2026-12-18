import test from 'node:test'
import assert from 'node:assert/strict'
import { nairaToKobo, amountProblem, waitingTopups, naira } from './stayTopupLogic.js'

test('nairaToKobo reads what people type', () => {
  assert.equal(nairaToKobo('50,000'), 5000000)
  assert.equal(nairaToKobo('₦20000'), 2000000)
  assert.equal(nairaToKobo('1500.5'), 150050)
  assert.equal(nairaToKobo(''), null)
  assert.equal(nairaToKobo('abc'), null)
  assert.equal(nairaToKobo('-5'), null)
})
test('the smallest amount is the hotel\'s, the largest is optional', () => {
  const rules = { min_kobo: 500000, max_kobo: null }
  assert.match(amountProblem(100000, rules), /smallest amount is ₦5,000/)
  assert.equal(amountProblem(900000000, rules), '')                      // no limit unless the hotel sets one
  assert.match(amountProblem(30000000, { ...rules, max_kobo: 20000000 }), /most you can add at once is ₦200,000/)
  assert.match(amountProblem(null, rules), /Enter how much/)
})
test('waiting top-ups', () => {
  assert.deepEqual(waitingTopups([{ status: 'paid' }, { status: 'pending', reference: 'x' }]), [{ status: 'pending', reference: 'x' }])
  assert.equal(naira(5000000), '₦50,000')
})
