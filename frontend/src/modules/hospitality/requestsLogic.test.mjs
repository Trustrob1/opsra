import test from 'node:test'
import assert from 'node:assert/strict'
import { payChoices, depositLeast, depositProblem, firstChoice, payNote, doneBox, peek, toCsv, ago, requestTabsOnly } from './requestsLogic.js'

const svc = { pay_timings: ['before', 'after', 'deposit'], pay_methods: ['room_bill', 'cash', 'card', 'bank_transfer', 'pos'], deposit_min_pct: 50 }

test('a fully open service offers the right ways for each time', () => {
  const c = payChoices(svc, 300000, { card: true, bank_transfer: true })
  assert.deepEqual(c.whens, ['before', 'after', 'deposit'])
  assert.deepEqual(c.howFor('after'), ['room_bill', 'cash', 'bank_transfer', 'pos'])
  assert.deepEqual(c.howFor('before'), ['cash', 'card', 'bank_transfer', 'pos'])
  assert.deepEqual(c.howFor('deposit'), ['card', 'bank_transfer'])
})

test('card and transfer disappear when the hotel cannot take them online', () => {
  const c = payChoices(svc, 300000, { card: false, bank_transfer: false })
  assert.deepEqual(c.howFor('before'), ['cash', 'pos'])
  assert.deepEqual(c.whens, ['before', 'after'])               // no deposit without card or transfer
})

test('a price on request can only be paid after', () => {
  const c = payChoices(svc, 0, { card: true })
  assert.deepEqual(c.whens, ['after'])
  assert.ok(!c.howFor('after').includes('card'))
})

test('a plain service keeps the old way: room bill, after', () => {
  const c = payChoices({}, 300000, {})
  assert.deepEqual(c.whens, ['after'])
  assert.deepEqual(c.howFor('after'), ['room_bill'])
  assert.deepEqual(firstChoice({}, 300000, {}), { when: 'after', how: 'room_bill' })
})

test('deposit rules round up and stay below the full price', () => {
  assert.equal(depositLeast(300001, 50), 150001)
  assert.match(depositProblem(100000, 300000, 50), /at least ₦1,500/)
  assert.match(depositProblem(300000, 300000, 50), /less than the full price/)
  assert.equal(depositProblem(150000, 300000, 50), '')
  assert.match(depositProblem(0, 300000, 50), /Enter/)
})

test('the button note says what will happen', () => {
  assert.equal(payNote({ when: 'after', how: 'room_bill' }, 300000), 'Added to your room bill when it is done.')
  assert.equal(payNote({ when: 'after', how: 'cash' }, 300000), 'You pay cash when it is done.')
  assert.equal(payNote({ when: 'before', how: 'card' }, 300000), 'You pay ₦3,000 by card now.')
  assert.equal(payNote({ when: 'deposit', how: 'bank_transfer' }, 300000, 150000), 'You pay ₦1,500 by bank transfer now and ₦1,500 later.')
})

test('the done box knows what is paid, what is left, and when it must wait', () => {
  const dep = doneBox({ total_kobo: 300000, pay_to: 'hotel', pay_method: 'card', pay: { state: 'paid', amount_kobo: 150000 } })
  assert.equal(dep.paidOnline, 150000); assert.equal(dep.left, 150000); assert.equal(dep.blocked, false)
  assert.equal(doneBox({ total_kobo: 300000, pay_to: 'hotel', pay: { state: 'waiting', amount_kobo: 300000 } }).blocked, true)
  assert.equal(doneBox({ total_kobo: 300000, pay_to: 'hotel', pay_method: 'cash' }).pick, 'cash')
  assert.equal(doneBox({ total_kobo: 300000, pay_to: 'hotel', pay_method: 'room_bill' }).pick, 'room_bill')
  assert.deepEqual(doneBox({ total_kobo: 0, pay_to: 'provider' }).methods, [])
  assert.equal(doneBox({ total_kobo: 0, pay_to: 'hotel', on_request: true }).needsPrice, true)
})

test('the Today panel shows new ones first and counts the rest', () => {
  const rows = [{ id: 1, status: 'confirmed', created_at: '2026-12-18T09:00' }, { id: 2, status: 'waiting', created_at: '2026-12-18T10:00' }, { id: 3, status: 'waiting', created_at: '2026-12-18T09:30' }, { id: 4, status: 'waiting', created_at: '2026-12-18T11:00' }, { id: 5, status: 'waiting', created_at: '2026-12-18T12:00' }]
  const p = peek(rows, 3)
  assert.deepEqual(p.shown.map((r) => r.id), [3, 2, 4]); assert.equal(p.more, 2)
})

test('the CSV quotes what needs quoting', () => {
  const csv = toCsv([{ created_at: '2026-12-18', room: '101', guest_name: 'Eze, Chidi', title: 'Laundry "rush"', status: 'done', handled_job: 'guest_services', total_kobo: 250000, pay_label: 'Cash N2,500' }])
  assert.equal(csv.split('\n')[1], '2026-12-18,101,"Eze, Chidi","Laundry ""rush""",done,Guest services,2500,"Cash N2,500"')
})

test('time text and tab limits', () => {
  const now = new Date('2026-12-18T12:00:00Z').getTime()
  assert.equal(ago('2026-12-18T11:55:00Z', now), '5 min ago'); assert.equal(ago('2026-12-18T09:00:00Z', now), '3 h ago'); assert.equal(ago('2026-12-16T12:00:00Z', now), '2 d ago')
  assert.equal(requestTabsOnly({ guest_services: true }), true); assert.equal(requestTabsOnly({ guest_services: true, front_desk: true }), false)
})
