import test from 'node:test'
import assert from 'node:assert/strict'
import { toKoboOrNull, nairaText, toDraft, fromDraft, badMoney } from './setupPlan.js'

test('money is read as typed, and never invented', () => {
  assert.equal(toKoboOrNull('35,000'), 3500000)
  assert.equal(toKoboOrNull('₦ 1500.50'), 150050)
  assert.equal(toKoboOrNull(''), null)
  assert.equal(toKoboOrNull('about 20k'), null)
  assert.equal(nairaText(3500000), '35,000')
  assert.equal(nairaText(null), '')
})

test('a row goes to the inputs and back unchanged', () => {
  const row = { name: 'Standard', count: 12, start: null, max_guests: 2, price_kobo: 3500000, deposit_kobo: null }
  assert.deepEqual(fromDraft(toDraft(row)), row)
  assert.equal(badMoney({ price_kobo: '12x' }), true)
  assert.equal(badMoney({ price_kobo: '' }), false)
})
