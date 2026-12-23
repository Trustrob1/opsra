import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planProblem, planBody, priceRows, planForm, emptyPlan, planLength, lowestPrice, totalFor, minutesOver, overText, endsAt, hoursText, isHours } from './shortStayLogic.js'

test('a plan needs a name, sensible hours and at least one price', () => {
  const f = emptyPlan()
  assert.match(planProblem(f), /name/)
  f.name = 'Three hours'
  assert.match(planProblem(f), /price/)
  f.types = { t1: '20000' }
  assert.equal(planProblem(f), '')
  assert.match(planProblem({ ...f, hours: '0' }), /hours/)
  assert.match(planProblem({ ...f, mode: 'per_hour', min_hours: '5', max_hours: '2' }), /fewer/)
  assert.match(planProblem({ ...f, rooms: [{ unit_id: '', price: '1' }] }), /one-room/)
})

test('naira on the screen becomes kobo, and an edit reads back the same', () => {
  const f = { ...emptyPlan(), name: ' Three ', deposit: '1000', types: { t1: '20000', t2: '' }, rooms: [{ unit_id: 'u1', price: '25000' }] }
  assert.deepEqual(planBody(f), { name: 'Three', mode: 'fixed', hours: 3, deposit_kobo: 100000 })
  assert.deepEqual(priceRows(f), [{ unit_type_id: 't1', price_kobo: 2000000 }, { unit_id: 'u1', price_kobo: 2500000 }])
  const plan = { ...planBody(f), prices: priceRows(f) }
  assert.deepEqual(planForm(plan).types, { t1: '20000' })
  assert.equal(lowestPrice(plan), 2000000)
})

test('lengths, totals, time over and end times', () => {
  assert.equal(planLength({ mode: 'fixed', hours: 1 }), '1 hour')
  assert.equal(planLength({ mode: 'per_hour', min_hours: 2, max_hours: 5 }), '2 to 5 hours')
  assert.equal(totalFor({ mode: 'per_hour' }, 700000, 4), 2800000)
  assert.equal(totalFor({ mode: 'fixed' }, 700000, 4), 700000)
  const r = { kind: 'hours', start_at: '2030-01-10T16:00:00Z', end_at: '2030-01-10T19:00:00Z' }
  assert.ok(isHours(r))
  assert.equal(hoursText(r), '3 hours')
  assert.equal(minutesOver(r, Date.parse('2030-01-10T19:20:00Z')), 20)
  assert.equal(minutesOver(r, Date.parse('2030-01-10T18:00:00Z')), 0)
  assert.equal(overText(80), '1 h 20 min over')
  assert.equal(endsAt(3, '2030-01-10', '23:00').getDate(), 11)
})
