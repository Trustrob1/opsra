import assert from 'node:assert/strict'
import { buildCalendar, dayKeyOf, dayTitle, weekOf, shiftDay, groupTimes, fmtDuration } from './bookingCalendar.js'

const tz = 'Africa/Lagos'   // UTC+1
const slots = ['2026-11-21T08:00:00Z', '2026-11-21T08:30:00Z', '2026-11-30T23:30:00Z', '2026-12-02T09:00:00Z']
const c = buildCalendar(slots, tz)

// 23:30Z on 30 Nov is 00:30 on 1 Dec in Lagos
assert.equal(dayKeyOf('2026-11-30T23:30:00Z', tz), '2026-12-01')
assert.deepEqual(c.dayKeys, ['2026-11-21', '2026-12-01', '2026-12-02'])
assert.deepEqual(c.months.map((m) => m.key), ['2026-11', '2026-12'])
assert.equal(c.months[0].label, 'November 2026')

// 1 Nov 2026 is a Sunday, Monday-first grid => 6 blank cells before it
const nov = c.months[0].cells
assert.equal(nov.slice(0, 6).every((x) => x === null), true)
assert.equal(nov[6].n, 1)
assert.equal(nov.length, 6 + 30)
assert.equal(nov.find((x) => x && x.key === '2026-11-21').count, 2)
assert.equal(nov.find((x) => x && x.key === '2026-11-22').count, 0)

// 1 Dec 2026 is a Tuesday => 1 blank
assert.equal(c.months[1].cells.filter((x) => x === null).length, 1)
assert.equal(dayTitle('2026-11-21'), 'Sat 21 Nov')
assert.deepEqual(buildCalendar([], tz).months, [])
// BOOKING-UI-C: week strip, time groups, durations
const wk = weekOf('2026-12-02', c.byDay)
assert.deepEqual(wk.map((x) => x.key), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])
assert.equal(wk[0].wd, 'Mon')
assert.equal(wk[1].count, 1)
assert.equal(wk[3].count, 0)
assert.equal(weekOf('2026-11-30', c.byDay)[0].key, '2026-11-30')   // a Monday is its own week start
assert.equal(weekOf('2026-12-06', c.byDay)[0].key, '2026-11-30')   // a Sunday belongs to the week before
assert.equal(shiftDay('2026-11-30', 7), '2026-12-07')
assert.equal(shiftDay('2026-12-01', -7), '2026-11-24')
// 07:30Z = 08:30 Lagos (morning), 10:30Z = 11:30 (morning), 11:00Z = 12:00 (afternoon), 16:00Z = 17:00 (evening)
const g = groupTimes(['2026-12-02T07:30:00Z', '2026-12-02T11:00:00Z', '2026-12-02T16:00:00Z', '2026-12-02T10:30:00Z'], tz)
assert.deepEqual(g.map((x) => x.label), ['Morning', 'Afternoon', 'Evening'])
assert.deepEqual(g[0].items, ['2026-12-02T07:30:00Z', '2026-12-02T10:30:00Z'])   // 11:30 Lagos is still morning
assert.deepEqual(g[1].items, ['2026-12-02T11:00:00Z'])
assert.deepEqual(groupTimes(['2026-12-02T15:00:00Z'], tz).map((x) => x.label), ['Afternoon'])
assert.deepEqual(groupTimes([], tz), [])
assert.equal(fmtDuration(60), '1 hour')
assert.equal(fmtDuration(40), '40 min')
assert.equal(fmtDuration(90), '1 hr 30 min')
assert.equal(fmtDuration(120), '2 hours')
assert.equal(fmtDuration(null), '')
console.log('bookingCalendar ok')
