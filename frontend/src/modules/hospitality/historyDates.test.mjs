import { test } from 'node:test'
import assert from 'node:assert/strict'
import { periodRange, periodParams, periodLabel, monthCells, moveMonth, tapDay, pieces } from './historyDates.js'

const now = Date.parse('2026-12-30T12:00:00Z')

test('periods become server params in Lagos days', () => {
  assert.deepEqual(periodParams({ key: '7' }, now), { days: 7 })
  assert.deepEqual(periodParams({ key: 'all' }, now), { days: 0 })
  assert.deepEqual(periodParams({ key: 'today' }, Date.parse('2026-12-30T23:30:00Z')), { days: 0, date_from: '2026-12-31', date_to: '2026-12-31' })
  assert.deepEqual(periodParams({ key: 'yesterday' }, now), { days: 0, date_from: '2026-12-29', date_to: '2026-12-29' })
  assert.deepEqual(periodParams({ key: 'pick', from: '2026-12-25', to: '2026-12-30' }, now), { days: 0, date_from: '2026-12-25', date_to: '2026-12-30' })
})

test('the button words', () => {
  assert.equal(periodLabel({ key: '30' }, now), 'Last 30 days')
  assert.equal(periodLabel({ key: 'pick', from: '2026-12-25', to: '2026-12-30' }, now), '25 to 30 Dec')
  assert.equal(periodLabel({ key: 'pick', from: '2026-12-25', to: '2026-12-25' }, now), '25 Dec')
  assert.equal(periodLabel({ key: 'pick', from: '2026-11-28', to: '2026-12-03' }, now), '28 Nov to 3 Dec')
})

test('calendar cells, months and tapping', () => {
  const cells = monthCells('2026-12')
  assert.equal(cells.filter((c) => c === null).length, 1)
  assert.equal(cells.length, 32)
  assert.equal(moveMonth('2026-12', 1), '2027-01')
  assert.equal(moveMonth('2026-01', -1), '2025-12')
  assert.deepEqual(tapDay({ from: null, to: null }, '2026-12-30'), { from: '2026-12-30', to: null })
  assert.deepEqual(tapDay({ from: '2026-12-30', to: null }, '2026-12-25'), { from: '2026-12-25', to: '2026-12-30' })
  assert.deepEqual(tapDay({ from: '2026-12-25', to: '2026-12-30' }, '2026-12-01'), { from: '2026-12-01', to: null })
})

test('the days a period covers', () => {
  assert.deepEqual(periodRange({ key: 'today' }, now), { from: '2026-12-30', to: '2026-12-30' })
  assert.deepEqual(periodRange({ key: 'yesterday' }, now), { from: '2026-12-29', to: '2026-12-29' })
  assert.deepEqual(periodRange({ key: '7' }, now), { from: '2026-12-24', to: '2026-12-30' })
  assert.deepEqual(periodRange({ key: 'pick', from: '2026-12-25', to: '2026-12-27' }, now), { from: '2026-12-25', to: '2026-12-27' })
})

test('highlight pieces', () => {
  assert.deepEqual(pieces('1 × 4TH STREET WINE', '4th street'), [['1 × ', false], ['4TH STREET', true], [' WINE', false]])
  assert.deepEqual(pieces('abc', ''), [['abc', false]])
})
