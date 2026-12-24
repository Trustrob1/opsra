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

test('countdown and timeline for the front desk', async () => {
  const { countdown, durationText, timelineRange, hourLabel } = await import('./shortStayLogic.js')
  const stay = { start_at: '2026-12-23T10:00:00Z', end_at: '2026-12-23T13:00:00Z' }
  const at = (t) => new Date(t).getTime()
  assert.deepEqual(countdown(stay, at('2026-12-23T12:35:00Z')), { over: false, soon: true, pct: 86, label: '25 min left' })
  assert.equal(countdown(stay, at('2026-12-23T13:20:00Z')).label, '20 min over')
  assert.equal(durationText(85), '1 h 25 min')
  const rooms = [{ bars: [{ kind: 'short', from: '2026-12-23T09:30:00Z', to: '2026-12-23T12:00:00Z' }, { kind: 'night', from: '2026-12-23T00:00:00Z', to: '2026-12-24T00:00:00Z' }] }]
  assert.deepEqual(timelineRange(rooms, '2026-12-23T00:00:00Z'), [9, 22])
  assert.equal(hourLabel(12), '12 pm')
})

// SHORT-STAY-3: the one-line price
{
  const { simplePrice, simpleForm, hasPrice, examples, planBody, priceRows } = await import('./shortStayLogic.js')
  const assert = (await import('node:assert')).default
  const fresh = simplePrice([], ['a', 'b'])
  assert.equal(fresh.hours, '2'); assert.equal(hasPrice(fresh), false)
  const typed = { ...fresh, price: '20000' }
  assert.deepEqual(priceRows(simpleForm(typed, ['a', 'b'])), [{ unit_type_id: 'a', price_kobo: 2000000 }, { unit_type_id: 'b', price_kobo: 2000000 }])
  assert.equal(planBody(simpleForm(typed, ['a'])).hours, 2)
  const plan = { id: 'p', name: 'Short', mode: 'fixed', hours: 2, prices: [{ unit_type_id: 'a', price_kobo: 2000000 }] }
  assert.equal(simplePrice([plan], ['a']).price, '20000')
  assert.equal(simplePrice([plan], ['a', 'b']).byType, true)
  assert.equal(simplePrice([plan, plan], ['a']), null)
  assert.equal(simplePrice([{ ...plan, mode: 'per_hour' }], ['a']), null)
  assert.equal(simplePrice([{ ...plan, prices: [{ unit_id: 'u', unit_type_id: 'a', price_kobo: 1 }] }], ['a']), null)
  assert.deepEqual(examples('2', '20000', '10000'), [[2, 20000], [3, 30000], [5, 50000]])
  assert.deepEqual(examples('2', '', '10000'), [])
}
