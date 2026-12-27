import test from 'node:test'
import assert from 'node:assert/strict'
import { commas, kobo, nights, owes, problem, used } from './openingLogic.js'
import { statement } from './statement.js'

const T = '2026-12-27'
const row = { name: 'A', unit_id: 'u', arrived: '2026-12-03', leaves: '', rate: '15,000', paid: '360,000', deposit: '' }

test('a long stay counts tonight; a fixed stay counts the whole stay', () => {
  assert.equal(nights('2026-12-03', '', T), 25)
  assert.equal(nights('2026-12-26', '2026-12-29', T), 3)
  assert.equal(owes(row, T), 1500000)
  assert.equal(owes({ ...row, arrived: '2026-12-26', leaves: '2026-12-29', rate: '25,000', paid: '75,000' }, T), 0)
})
test('typing and checks', () => {
  assert.equal(commas('360000'), '360,000')
  assert.equal(kobo('15,000'), 1500000)
  assert.equal(problem(row, T), '')
  assert.match(problem({ ...row, leaves: '2026-12-01' }, T), /leaving date/)
  assert.equal(used({ name: '', unit_id: '', arrived: '', rate: '15,000', paid: '', deposit: '' }), false)
})
test('the bill shows nights before Opsra as one line, then what was paid', () => {
  const list = []
  for (let d = 3; d <= 27; d++) list.push({ date: `2026-12-${String(d).padStart(2, '0')}`, rate_kobo: 1500000 })
  const r = { status: 'checked_in', check_in: '2026-12-03', unit_number: '102', nightly_rates: list, opening: { from: T, paid_kobo: 36000000 } }
  const s = statement(r, { room_kobo: 37500000, entries: [], payments: [], opening_paid_kobo: 36000000 }, T)
  assert.deepEqual(s.rows.map((x) => [x.charge, x.paid, x.left]), [[36000000, 0, -36000000], [0, 36000000, 0], [1500000, 0, -1500000]])
  assert.equal(s.rows[0].title, 'Before Opsra: 24 nights, 3 Dec to 26 Dec')
  assert.equal(s.rows[1].title, 'Paid before Opsra')
})
