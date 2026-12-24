import test from 'node:test'
import assert from 'node:assert/strict'
import { toggleChip, hasChip, sendLabel, nextForTaker, tableOrRoom, tableLabel, menuGroup, maxOf, cartTotal, nothingToMake } from './takeLogic.js'

test('quick notes go on and off and keep what was typed', () => {
  assert.equal(toggleChip('', 'No pepper'), 'No pepper')
  assert.equal(toggleChip('well done', 'No ice'), 'well done, No ice')
  assert.equal(toggleChip('No pepper, well done', 'No pepper'), 'well done')
  assert.ok(hasChip('no pepper', 'No pepper'))
})

test('the send button says where things go', () => {
  const l = (outlet, quantity, status = 'new') => ({ outlet, quantity, status })
  assert.equal(sendLabel([l('restaurant', 2), l('restaurant', 1), l('bar', 3), l('bar', 9, 'sent')]), 'Send order (3 to kitchen, 3 to bar)')
  assert.equal(sendLabel([l('bar', 1)]), 'Send order (1 to bar)')
})

test('what an order taker does next', () => {
  const o = (outlet, ...s) => ({ outlet, lines: s.map((status) => ({ status })) })
  assert.equal(nextForTaker(o('restaurant', 'ready', 'new')), 'send')
  assert.equal(nextForTaker(o('room_service', 'ready', 'served')), 'deliver')
  assert.equal(nextForTaker(o('room_service', 'ready', 'preparing')), 'serve')
  assert.equal(nextForTaker(o('restaurant', 'served')), 'add')
  assert.equal(tableOrRoom({}), 'Walk-in')
})

test('the menu-first order', () => {
  assert.equal(tableLabel('4'), 'Table 4')
  assert.equal(tableLabel('T1'), 'Table T1')
  assert.equal(tableLabel('Poolside 1'), 'Poolside 1')
  assert.equal(tableOrRoom({ guest_name: 'Mr Ade' }), 'Mr Ade')
  assert.equal(menuGroup({ is_shop: true, category: 'x' }), 'Shop items')
  assert.equal(menuGroup({ outlet: 'bar' }), 'Drinks')
  assert.equal(maxOf({ portions: 3 }), 3)
  assert.equal(maxOf({ portions: null }), 99)
  assert.equal(cartTotal([{ item: { price_kobo: 500 }, qty: 3 }]), 1500)
  assert.ok(nothingToMake([{ item: { is_shop: true } }, { item: { outlet: 'games' } }]))
  assert.ok(!nothingToMake([{ item: { is_shop: true } }, { item: { outlet: 'bar' } }]))
  assert.ok(!nothingToMake([]))
})
