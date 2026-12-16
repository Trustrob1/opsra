import test from 'node:test'
import assert from 'node:assert/strict'
import { groupOf, splitTabs, tabFor } from './moduleGroups.js'

const manager = [['orders', 'Orders'], ['kitchen', 'Kitchen & bar'], ['history', 'Order history'], ['stock', 'Stock'], ['prep', 'Prep'], ['menu', 'Menu'], ['requests', 'Requests'], ['reports', 'Stock reports']]

test('every tab belongs to a group, unknown ones go with the orders', () => {
  assert.equal(groupOf('prep'), 'stock')
  assert.equal(groupOf('reports'), 'stock')
  assert.equal(groupOf('kitchen'), 'orders')
  assert.equal(groupOf('tables'), 'orders')
  assert.equal(groupOf('menu'), 'stock')                      // PREP-3: Menu lives with Stock and Prep
})
test('a manager sees two groups with the tabs split between them', () => {
  const s = splitTabs(manager)
  assert.deepEqual(s.groups, ['orders', 'stock'])
  assert.deepEqual(s.byGroup.orders.map((t) => t[0]), ['orders', 'kitchen', 'history'])
  assert.deepEqual(s.byGroup.stock.map((t) => t[0]), ['stock', 'prep', 'menu', 'requests', 'reports'])
})
test('someone with tabs in one group only gets no switch', () => {
  assert.deepEqual(splitTabs([['take', 'Take orders'], ['kitchen', 'Kitchen & bar']]).groups, ['orders'])
  assert.deepEqual(splitTabs([['stock', 'Stock']]).groups, ['stock'])
})
test('choosing a group opens the tab last used there, else its first', () => {
  const s = splitTabs(manager)
  assert.equal(tabFor('stock', s.byGroup, {}), 'stock')
  assert.equal(tabFor('stock', s.byGroup, { stock: 'reports' }), 'reports')
  assert.equal(tabFor('orders', s.byGroup, { orders: 'gone' }), 'orders')
  assert.equal(tabFor('stock', splitTabs([['take', 'x']]).byGroup, {}), '')
})
