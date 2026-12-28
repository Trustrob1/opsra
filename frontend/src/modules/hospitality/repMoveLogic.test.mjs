import test from 'node:test'
import assert from 'node:assert/strict'
import { cardTitle, countState, moveState } from './repMoveLogic.js'

const items = [{ product_id: 'p', variant: '', unit: 'pcs', available: 11, label: 'Trophy' }]

test('send is ready only with a listed item and no more than is there', () => {
  const ok = moveState(items, [{ key: 1, item: 'p|', qty: '6' }])
  assert.equal(ok.ready, true)
  assert.equal(ok.label, 'Send 6 items')
  assert.deepEqual(ok.lines, [{ product_id: 'p', variant: '', quantity: 6 }])
  assert.deepEqual(moveState(items, [{ key: 1, item: 'p|', qty: '12' }]).over, [1])
  assert.equal(moveState(items, [{ key: 1, item: 'p|', qty: '12' }]).ready, false)
  assert.equal(moveState(items, [{ key: 1, item: '', qty: '' }]).ready, false)
  assert.equal(moveState(items, [{ key: 1, item: 'p|', qty: '1' }, { key: 2, item: 'p|', qty: '1' }]).ready, false)
})

test('a short count needs a reason and more than was sent is refused', () => {
  const sent = [{ line_id: 'l', quantity: 6, unit: 'pcs' }]
  assert.equal(countState(sent, { l: '6' }, '').label, 'Accept 6 items')
  assert.equal(countState(sent, { l: '5' }, '').ready, false)
  assert.equal(countState(sent, { l: '5' }, 'broke').ready, true)
  assert.equal(countState(sent, { l: '7' }, '').ready, false)
  assert.equal(countState(sent, { l: '' }, '').ready, false)
  assert.equal(cardTitle({ lines: sent }), '6 items')
})
