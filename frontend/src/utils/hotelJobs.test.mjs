import test from 'node:test'
import assert from 'node:assert/strict'
import { isHotelManager, hotelScreens, hotelHome, hotelTabs, screenForAlert, canSeeAdmin } from './hotelJobs.js'

const user = (permissions = {}, template = 'customer_success') => ({ roles: { template, permissions } })
const bar = (u, opts) => hotelTabs(hotelScreens(u, opts))

test('each job gets its own bottom bar', () => {
  assert.deepEqual(bar(user({ front_desk: true })), ['hosp-quick', 'hosp-res', 'hosp-store', 'mywork'])
  assert.deepEqual(bar(user({ pos_cashier: true })), ['hosp-quick', 'hosp-store', 'hosp-rb', 'mywork'])
  assert.deepEqual(bar(user({ order_taker: true })), ['hosp-quick', 'hosp-rb', 'mywork'])
  assert.deepEqual(bar(user({ kitchen: true })), ['hosp-store', 'hosp-rb', 'mywork'])
  assert.deepEqual(bar(user({ housekeeping: true })), ['hosp-hk', 'mywork'])
  assert.deepEqual(bar(user({ hk_supervisor: true }), { canHr: true }), ['hosp-hk', 'hr', 'mywork'])
  assert.deepEqual(bar(user({ storekeeper: true })), ['hosp-store', 'hosp-rb', 'hosp-stock', 'mywork'])
  assert.deepEqual(bar(user({}, 'inventory_manager')), ['inventory', 'mywork'])
  assert.deepEqual(bar(user({})), ['mywork'])
})

test('the rest is under More', () => {
  assert.deepEqual([...hotelScreens(user({ front_desk: true }))].sort(), ['conversations', 'hosp-hk', 'hosp-quick', 'hosp-rb', 'hosp-res', 'hosp-store', 'invoices', 'mywork', 'sales'])
  assert.equal(hotelScreens(user({ order_taker: true })).has('sales'), false)
  assert.equal(hotelScreens(user({ kitchen: true })).has('conversations'), false)
  assert.equal(hotelScreens(user({}, 'finance'), { canAccounts: true }).has('accounts'), true)
})

test('each person opens on their own screen', () => {
  assert.equal(hotelHome(hotelScreens(user({ front_desk: true })), user({ front_desk: true })), 'hosp-quick')
  assert.equal(hotelHome(hotelScreens(user({ order_taker: true })), user({ order_taker: true })), 'hosp-rb')
  assert.equal(hotelHome(hotelScreens(user({ housekeeping: true }))), 'hosp-hk')
  assert.equal(hotelHome(hotelScreens(user({ pos_cashier: true })), user({ pos_cashier: true })), 'hosp-quick')
  assert.equal(hotelHome(hotelScreens(user({}, 'inventory_manager'))), 'inventory')
  assert.equal(hotelHome(hotelScreens(user({}))), 'mywork')
})

test('managers and admins', () => {
  assert.equal(isHotelManager(user({}, 'owner')), true)
  assert.equal(isHotelManager(user({ manage_property_settings: true })), true)
  assert.equal(isHotelManager(user({ front_desk: true })), false)
  assert.equal(canSeeAdmin(user({ manage_roles: true })), true)
  assert.equal(canSeeAdmin(user({ front_desk: true })), false)
})

test('a tapped alert opens the matching screen', () => {
  assert.equal(screenForAlert({ resource_type: 'hosp-res' }), 'hosp-res')
  assert.equal(screenForAlert({ resource_type: 'housekeeping' }), 'hosp-hk')
  assert.equal(screenForAlert({ resource_type: 'customer' }, { hotel: true }), 'conversations')
  assert.equal(screenForAlert({ resource_type: 'customer' }), null)
  assert.equal(screenForAlert({ resource_type: 'hr', title: 'Your roster is out' }, { canHr: true }), 'mywork')
  assert.equal(screenForAlert({ resource_type: 'hr', title: 'Ada asks for Leave' }, { canHr: true }), 'hr')
  assert.equal(screenForAlert({ resource_type: 'hr', title: 'Ada asks to swap with you' }, { canHr: true }), 'mywork')
  assert.equal(screenForAlert({ resource_type: 'hr', title: 'Ada asks for Leave' }), 'mywork')
})

test('SALES-LOGIN-1: a cashier limited to their sales point loses Make a sale and Invoices only', () => {
  const cashier = { roles: { template: 'support_agent', permissions: { pos_cashier: true } } }
  assert.deepEqual([...hotelScreens(cashier)].sort(), ['hosp-quick', 'hosp-rb', 'hosp-store', 'invoices', 'mywork', 'sales'])
  assert.deepEqual([...hotelScreens(cashier, { pointOnly: true })].sort(), ['hosp-quick', 'hosp-rb', 'hosp-store', 'mywork'])
  assert.equal(hotelHome(hotelScreens(cashier, { pointOnly: true }), cashier), 'hosp-quick')
  const waiter = { roles: { template: 'support_agent', permissions: { order_taker: true } } }
  assert.deepEqual([...hotelScreens(waiter, { pointOnly: true })].sort(), [...hotelScreens(waiter)].sort())
})
