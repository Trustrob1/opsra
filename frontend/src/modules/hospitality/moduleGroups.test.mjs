import test from 'node:test'
import assert from 'node:assert/strict'
import { groupOf, splitTabs, tabFor } from './moduleGroups.js'

const manager = [['orders', 'Orders'], ['history', 'All orders'], ['kitchen', 'Kitchen & bar'], ['live', 'Live orders'], ['prep', 'Prep'], ['requests', 'Requests'], ['stock', 'Stock'], ['reports', 'Stock reports']]

test('every tab belongs to a group, unknown ones go with the orders', () => {
  assert.equal(groupOf('prep'), 'stock')
  assert.equal(groupOf('reports'), 'stock')
  assert.equal(groupOf('live'), 'orders')
  assert.equal(groupOf('tables'), 'orders')
  assert.equal(groupOf('menu'), 'orders')
})
test('a manager sees two groups with the tabs split between them', () => {
  const s = splitTabs(manager)
  assert.deepEqual(s.groups, ['orders', 'stock'])
  assert.deepEqual(s.byGroup.orders.map((t) => t[0]), ['orders', 'history', 'kitchen', 'live'])
  assert.deepEqual(s.byGroup.stock.map((t) => t[0]), ['prep', 'requests', 'stock', 'reports'])
})
test('someone with tabs in one group only gets no switch', () => {
  assert.deepEqual(splitTabs([['take', 'Take orders'], ['live', 'Live orders']]).groups, ['orders'])
  assert.deepEqual(splitTabs([['stock', 'Stock']]).groups, ['stock'])
})
test('choosing a group opens the tab last used there, else its first', () => {
  const s = splitTabs(manager)
  assert.equal(tabFor('stock', s.byGroup, {}), 'prep')
  assert.equal(tabFor('stock', s.byGroup, { stock: 'reports' }), 'reports')
  assert.equal(tabFor('orders', s.byGroup, { orders: 'gone' }), 'orders')
  assert.equal(tabFor('stock', splitTabs([['take', 'x']]).byGroup, {}), '')
})
