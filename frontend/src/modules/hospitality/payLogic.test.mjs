import test from 'node:test'
import assert from 'node:assert/strict'
import { takeLabel, CHOOSE_METHOD } from './payLogic.js'

test('nothing chosen never reads as cash', () => {
  assert.equal(takeLabel('N100', '', false), CHOOSE_METHOD)
})

test('the button names the method', () => {
  assert.equal(takeLabel('N100', 'pos', false), 'Take N100 by POS')
  assert.equal(takeLabel('N100', 'cash', false), 'Take N100 in cash')
})

test('asks for the account or terminal first', () => {
  assert.equal(takeLabel('N100', 'pos', true), 'Choose the POS terminal')
  assert.equal(takeLabel('N100', 'bank_transfer', true), 'Choose the bank account')
})
