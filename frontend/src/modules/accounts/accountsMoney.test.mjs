import { test } from 'node:test'
import assert from 'node:assert/strict'
import { money, cleanAmount, withCommas, shortDay, pageText } from './accountsMoney.js'

test('money shows kobo only when there is some', () => {
  assert.equal(money(250000), '₦250,000')
  assert.equal(money(1500.5), '₦1,500.50')
  assert.equal(money(-13000), '−₦13,000')
  assert.equal(money(null), '₦0')
})
test('amount box keeps digits and two decimals', () => {
  assert.equal(cleanAmount('₦12,5a00.999'), '12500.99')
  assert.equal(cleanAmount('1.2.3'), '1.23')
  assert.equal(withCommas('1250000.5'), '1,250,000.5')
  assert.equal(withCommas('1000.'), '1,000.')
})
test('dates and page text', () => {
  assert.equal(shortDay('2026-12-09'), '9 Dec')
  assert.equal(shortDay(''), '')
  assert.equal(pageText(25, 25, 30), '26 to 30 of 30')
  assert.equal(pageText(0, 25, 0), '0')
})
