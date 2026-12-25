import test from 'node:test'
import assert from 'node:assert/strict'
import { buildBody, moneyLines, stockLines } from './correctionLogic.js'

const lines = [{ id: 'a', quantity: 2, status: 'served' }, { id: 'b', quantity: 1, status: 'new' }]

test('an item taken off needs to say where it went', () => {
  assert.equal(buildBody(lines, { qty: { a: 1 }, went: {}, add: [] }).missing, true)
  const r = buildBody(lines, { qty: { a: 1 }, went: { a: false }, add: [] })
  assert.deepEqual(r.body.lines, [{ line_id: 'a', quantity: 1, returned: false }])
  assert.equal(r.missing, false)
})

test('an unsent item needs no answer, and nothing changed is nothing to send', () => {
  assert.equal(buildBody(lines, { qty: { b: 0 }, went: {}, add: [] }).missing, false)
  assert.equal(buildBody(lines, { qty: {}, went: {}, add: [], method: 'cash' }, { paidMethod: 'cash' }).changed, false)
  assert.equal(buildBody(lines, { qty: {}, went: {}, add: [], method: 'pos' }, { paidMethod: 'cash' }).body.method, 'pos')
})

test('words', () => {
  assert.deepEqual(moneyLines([{ type: 'refund', method: 'cash', kobo: 700 }], String), ['Give back 700 in cash'])
  assert.deepEqual(stockLines([{ name: 'Water', quantity: 1, what: 'returned' }]), ['1 × Water: back into stock'])
})
