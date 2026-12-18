import test from 'node:test'
import assert from 'node:assert/strict'
import { waitText, whereText, itemsText, placesText, shown, newlyLate, lateIds, tiles, STAGES, NEXT, stationPills, openLines, progress, itemSteps, lineSub } from './liveLogic.js'

const o = (id, stage, extra = {}) => ({ order_id: id, number: `N${id}`, stage, late: false, table_name: null, room_number: null, guest_name: null, taken_by: 'Ada', places: ['kitchen'],
  lines: [{ name: 'Jollof rice', quantity: 2, status: 'preparing' }, { name: 'Salad', quantity: 1, status: 'served' }], ...extra })

test('wait reads in minutes, then hours', () => {
  assert.equal(waitText(0), '0 min'); assert.equal(waitText(18), '18 min'); assert.equal(waitText(65), '1 h 5 min')
})
test('where an order goes', () => {
  assert.equal(whereText(o(1, 'ready', { table_name: '4' })), 'Table 4')
  assert.equal(whereText(o(1, 'ready', { room_number: '12' })), 'Room 12')
  assert.equal(whereText(o(1, 'ready', { outlet: 'bar' }), { bar: 'Bar' }), 'Bar')
})
test('items still to serve leave out served ones', () => { assert.equal(itemsText(o(1, 'preparing')), '2 Jollof rice') })
test('places read as words', () => { assert.equal(placesText(o(1, 'ready', { places: ['bar', 'kitchen'] })), 'Bar + Kitchen') })
test('stage and search narrow the list', () => {
  const list = [o(1, 'ready', { table_name: '4' }), o(2, 'preparing', { guest_name: 'Obi' }), o(3, 'ready', { room_number: '12' })]
  assert.deepEqual(shown(list, '', '').map((x) => x.order_id), [1, 2, 3])
  assert.deepEqual(shown(list, 'ready', '').map((x) => x.order_id), [1, 3])
  assert.deepEqual(shown(list, '', ' obi ').map((x) => x.order_id), [2])
  assert.deepEqual(shown(list, '', 'jollof').length, 3)
  assert.deepEqual(shown(list, 'preparing', '12'), [])
})
test('a sound only for orders that just went late, never on the first look', () => {
  const a = o(1, 'ready', { late: true }); const b = o(2, 'ready', { late: false })
  assert.deepEqual(newlyLate(null, [a, b]), [])
  assert.deepEqual(newlyLate(lateIds([a, b]), [a, b]), [])
  assert.deepEqual(newlyLate(lateIds([b]), [a, b]), [1])
})
test('tiles follow the counts', () => {
  const t = tiles({ live: 9, in_kitchen: 4, preparing: 3, ready: 2, late: 2, average_wait: 65 })
  assert.deepEqual(t.map((x) => x[0]), ['Waiting', 'Preparing', 'Ready', 'Late', 'Average wait'])
  assert.equal(t[4][1], '1 h 5 min'); assert.equal(t[3][2], 'late')
})
test('the three stages read Waiting, Preparing, Ready to serve', () => { assert.deepEqual(STAGES.map((s) => s[1]), ['Waiting', 'Preparing', 'Ready to serve']) })
test('Start and Ready buttons, none for ready or served items', () => {
  assert.deepEqual(NEXT.sent, ['preparing', 'Start']); assert.deepEqual(NEXT.preparing, ['ready', 'Ready']); assert.equal(NEXT.ready, undefined); assert.equal(NEXT.served, undefined)
})
test('station buttons: plain Kitchen and Bar, or each station by name', () => {
  const main = [{ place: 'kitchen', point_id: null, name: 'Main kitchen' }, { place: 'bar', point_id: null, name: 'Main bar' }]
  assert.deepEqual(stationPills(main).map((p) => p.label), ['All', 'Kitchen', 'Bar'])
  const more = [...main, { place: 'bar', point_id: 'pool', name: 'Pool bar' }]
  assert.deepEqual(stationPills(more).map((p) => p.label), ['All', 'Main kitchen', 'Main bar', 'Pool bar'])
  assert.equal(stationPills(more)[3].pointId, 'pool'); assert.equal(stationPills(main)[1].pointId, 'main'); assert.deepEqual(stationPills(null).map((p) => p.key), ['all'])
})
test('only the items of the chosen station, and none already served', () => {
  const ord = o(1, 'preparing', { lines: [{ id: 1, name: 'Rice', status: 'sent', place: 'kitchen', point_id: null }, { id: 2, name: 'Beer', status: 'preparing', place: 'bar', point_id: 'pool' }, { id: 3, name: 'Gulder', status: 'ready', place: 'bar', point_id: null }, { id: 4, name: 'Salad', status: 'served', place: 'kitchen', point_id: null }] })
  const names = (pill) => openLines(ord, pill).map((l) => l.name)
  assert.deepEqual(names(null), ['Rice', 'Beer', 'Gulder']); assert.deepEqual(names({ place: 'all' }), ['Rice', 'Beer', 'Gulder'])
  assert.deepEqual(names({ place: 'bar', pointId: 'pool' }), ['Beer']); assert.deepEqual(names({ place: 'bar', pointId: 'main' }), ['Gulder']); assert.deepEqual(names({ place: 'kitchen', pointId: 'main' }), ['Rice'])
})

test('progress: not started, started, all ready, stuck', () => {
  const mk = (lines, extra = {}) => o(1, 'in_kitchen', { lines, ...extra })
  const L = (status, extra = {}) => ({ name: 'x', status, place: 'kitchen', point_id: null, ...extra })
  assert.deepEqual(progress(mk([L('sent'), L('sent')]), null), { total: 2, done: 0, started: 0, label: 'Not started', stuck: false })
  assert.equal(progress(mk([L('sent')], { late: true }), null).stuck, true)
  const p = progress(mk([L('preparing', { started_at: '2027-01-12T11:41:00Z' }), L('sent'), L('ready', { started_at: '2027-01-12T11:50:00Z' })], { late: true }), null)
  assert.equal(p.total, 3); assert.equal(p.done, 1); assert.equal(p.started, 2); assert.equal(p.label, 'Started 12:41'); assert.equal(p.stuck, false)
  assert.equal(progress(mk([L('ready'), L('served')]), null).label, 'All ready')
  assert.equal(progress(mk([L('preparing')]), null).label, 'Started')                       // started before the names were recorded
  assert.equal(progress(mk([L('sent', { place: 'bar' }), L('preparing', { place: 'kitchen', started_at: '2027-01-12T11:41:00Z' })]), { place: 'bar', pointId: 'main' }).label, 'Not started')
})

test('item steps and the short line under an item', () => {
  const now = new Date('2027-01-12T12:00:00Z')
  assert.deepEqual(itemSteps({ status: 'sent', sent_at: '2027-01-12T11:48:00Z' }, now), [['Sent', '12:48'], ['Not started yet', 'waiting 12 min']])
  const d = itemSteps({ status: 'ready', sent_at: '2027-01-12T11:36:00Z', started_at: '2027-01-12T11:41:00Z', started_by: 'Chidi', ready_at: '2027-01-12T11:49:00Z', ready_by: 'Bisi' }, now)
  assert.deepEqual(d, [['Sent', '12:36'], ['Started', 'by Chidi · 12:41'], ['Ready', 'by Bisi · 12:49 · 8 min to prepare']])
  assert.deepEqual(itemSteps({ status: 'preparing', sent_at: '2027-01-12T11:36:00Z' }, now)[1], ['Started', 'time not recorded'])
  assert.equal(lineSub({ status: 'preparing', started_at: '2027-01-12T11:41:00Z', started_by: 'Chidi' }), 'Started 12:41 by Chidi')
  assert.equal(lineSub({ status: 'sent' }), '')
})
