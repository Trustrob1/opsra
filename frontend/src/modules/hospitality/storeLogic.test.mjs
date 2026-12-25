import assert from 'node:assert/strict'
import { test } from 'node:test'
import { natural, answerText, byRequest, giveMost, unitsFor } from './storeLogic.js'

test('amounts show in the unit people say', () => {
  assert.deepEqual(natural(10000, 'g'), ['10', 'kg'])
  assert.deepEqual(natural(2500, 'g'), ['2.5', 'kg'])
  assert.deepEqual(natural(600, 'g'), ['600', 'g'])
  assert.deepEqual(natural(3000, 'ml'), ['3', 'l'])
  assert.deepEqual(natural(24, 'pcs'), ['24', 'pcs'])
})

test('the answer reads plainly', () => {
  assert.equal(answerText({ status: 'given', given_label: '10 kg', answered_by: 'Musa' }), 'Given 10 kg by Musa')
  assert.equal(answerText({ status: 'part', given_label: '3 kg', asked_label: '5 kg' }), 'Given 3 kg of 5 kg')
  assert.equal(answerText({ status: 'declined', reason: 'Out of stock' }), 'Declined: Out of stock')
  assert.equal(answerText({ status: 'waiting' }), 'Waiting for the store')
})

test('lines of one request stay together', () => {
  const r = byRequest([{ request_id: 'a', label: 'Rice' }, { request_id: 'a', label: 'Oil' }, { request_id: 'b', label: 'Eggs' }])
  assert.equal(r.length, 2)
  assert.equal(r[0].lines.length, 2)
})

test('never give more than the store holds', () => {
  assert.equal(giveMost({ asked: 5000, main_has: 3000 }), 3000)
  assert.equal(giveMost({ asked: 5000, main_has: 40000 }), 5000)
  assert.equal(giveMost({ asked: 5000, main_has: 0 }), 0)
  assert.equal(giveMost({ asked: 5000, main_has: null }), 5000)
})

test('a pack comes first when the item has one', () => {
  assert.equal(unitsFor({ unit: 'pcs', pack_size: 24, pack_name: 'crate' })[0][0], 'pack')
  assert.deepEqual(unitsFor({ unit: 'g' }).map((x) => x[0]), ['kg', 'g'])
})

// STORE-RECEIVE-1
test('counting: short needs a reason, never more than sent', async () => {
  const { countRows, chipOf } = await import('./storeLogic.js')
  const lines = [{ line_id: 'a', sent: 12, unit: 'pcs' }, { line_id: 'b', sent: 2500, unit: 'g' }]
  assert.equal(countRows(lines, { a: '12', b: '2.5' }, '').ready, true)
  assert.equal(countRows(lines, { a: '11', b: '2.5' }, '').ready, false)
  assert.equal(countRows(lines, { a: '11', b: '2.5' }, 'broken').ready, true)
  assert.equal(countRows(lines, { a: '13', b: '2.5' }, '').over, true)
  assert.equal(countRows(lines, { a: '', b: '2.5' }, '').ready, false)
  assert.equal(chipOf({ status: 'given', on_way: true }), 'on_way')
})
