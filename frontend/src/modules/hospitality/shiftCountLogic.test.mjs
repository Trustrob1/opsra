import { test } from 'node:test'
import assert from 'node:assert'
import { diffText, resultText, typed } from './shiftCountLogic.js'

test('differences and results read plainly', () => {
  assert.strictEqual(diffText(null, 'pcs'), 'Not counted')
  assert.strictEqual(diffText(0, 'pcs'), '✓ Matches')
  assert.strictEqual(diffText(-1, 'pcs'), '1 short')
  assert.strictEqual(diffText(1500, 'g'), '1.5 kg over')
  assert.strictEqual(resultText({ status: 'sent', short: 0, over: 0 }), 'All match')
  assert.strictEqual(resultText({ status: 'accepted', short: 2, over: 1 }), '2 short · 1 over')
  assert.strictEqual(resultText({ status: 'counting', counted: 5, items: 9 }), '5 of 9 counted')
})

test('zero is a count, an empty box is not', () => {
  assert.strictEqual(typed('0'), 0)
  assert.strictEqual(typed(''), null)
})
