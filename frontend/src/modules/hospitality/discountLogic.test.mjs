import test from 'node:test'
import assert from 'node:assert/strict'
import { discountKobo, discountState } from './discountLogic.js'

test('discount in kobo', () => {
  assert.equal(discountKobo({ percent: 10 }, 500000), 50000)
  assert.equal(discountKobo({ amount_kobo: 900000 }, 500000), 500000)
  assert.equal(discountKobo(null, 500000), 0)
})

test('within the limit, above it, and free', () => {
  assert.equal(discountState('percent', '10', 500000, 10, false).state, 'ok')
  assert.equal(discountState('percent', '20', 500000, 10, false).state, 'ask')
  assert.equal(discountState('percent', '20', 500000, 0, true).state, 'ok')
  assert.equal(discountState('amount', '500', 500000, 10, false).state, 'ok')
  assert.equal(discountState('amount', '5000', 500000, 10, true).state, 'all')
  assert.equal(discountState('percent', '100', 500000, 10, true).state, 'all')
  assert.equal(discountState('percent', '', 500000, 10, true).state, 'empty')
})
