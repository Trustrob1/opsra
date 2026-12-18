import test from 'node:test'
import assert from 'node:assert/strict'
import { cellText, filterRows, pageOf, presetRange, printPage, rangeLabel, staffColumn, stepRange } from './reportsLogic.js'

test('cells', () => {
  assert.equal(cellText({ k: 10250000 }), '₦102,500')
  assert.equal(cellText({ pct: -5 }), '▼ 5%')
  assert.equal(cellText({ pct: 6 }), '▲ 6%')
  assert.equal(cellText('12 nights'), '12 nights')
  assert.equal(cellText(null), '')
})

test('date presets and stepping', () => {
  assert.deepEqual(presetRange('week', '2026-12-09'), ['2026-12-07', '2026-12-09'])
  assert.deepEqual(presetRange('week', '2026-12-07'), ['2026-12-07', '2026-12-07'])
  assert.deepEqual(presetRange('last', '2026-01-15'), ['2025-12-01', '2025-12-31'])
  assert.deepEqual(stepRange('2026-12-07', '2026-12-09', -1, '2026-12-09'), ['2026-12-04', '2026-12-06'])
  assert.deepEqual(stepRange('2026-12-07', '2026-12-09', 1, '2026-12-09'), ['2026-12-07', '2026-12-09'])
  assert.deepEqual(stepRange('2026-12-08', '2026-12-08', 1, '2026-12-09'), ['2026-12-09', '2026-12-09'])
  assert.equal(rangeLabel('2026-12-07', '2026-12-09'), '7 – 9 Dec 2026')
})

test('search, staff filter and pages', () => {
  const rows = [['09:00', 'Mrs Ade', 'Kemi', { k: 500000 }], ['10:00', 'Mr Bello', 'Tunde', { k: 100 }]]
  assert.equal(staffColumn(['Time', 'From', 'Taken by', 'Amount']), 2)
  assert.equal(filterRows(rows, 'bello').length, 1)
  assert.equal(filterRows(rows, '5,000').length, 1)
  assert.equal(filterRows(rows, '', 2, 'Kemi')[0][1], 'Mrs Ade')
  const p = pageOf([1, 2, 3, 4, 5], 9, 2)
  assert.deepEqual([p.page, p.pages, p.items, p.text], [2, 3, [5], '5–5 of 5'])
})

test('printed page escapes what people typed', () => {
  const html = printPage({ title: 'T', cards: [], sections: [{ title: 'S', total: '', cols: ['', ''], rows: [{ label: '<img src=x>', value: { k: 1 } }] }] })
  assert.ok(html.includes('&lt;img src=x&gt;'))
  assert.ok(!html.includes('<img'))
})

test('GUEST-BAL-1: Guest balances is the last report tab', async () => {
  const { KINDS } = await import('./reportsLogic.js')
  assert.equal(KINDS[KINDS.length - 1][0], 'guest-balances')
  assert.equal(KINDS.find(([id]) => id === 'spending')[1], 'Spending')
})
