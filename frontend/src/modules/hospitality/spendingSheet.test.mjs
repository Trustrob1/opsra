import test from 'node:test'
import assert from 'node:assert/strict'
import { longRange, hasSpending, spendingSheet } from './spendingSheet.js'

const sp = { in_kobo: 12000000, in_card_kobo: 7000000, in_transfer_kobo: 5000000, count: 3, held_kobo: 4100000, held_more: 2, returned_kobo: 0, to_return_kobo: 5000000, not_received_kobo: 3000000,
  by_day: [{ date: '2026-12-17', card_kobo: 0, transfer_kobo: 0, count: 0 }, { date: '2026-12-18', card_kobo: 7000000, transfer_kobo: 5000000, count: 3 }],
  by_account: [{ label: 'Paystack (card)', count: 1, kobo: 7000000 }, { label: 'GTB 6789', count: 2, kobo: 5000000 }],
  held: [{ reservation_id: 'r1', guest_name: 'Ada Obi', unit_number: '204', added_kobo: 5000000, spent_kobo: 900000, held_kobo: 4100000 }] }

test('the range reads in words', () => {
  assert.equal(longRange('2026-12-14', '2026-12-18'), '14 to 18 December 2026')
  assert.equal(longRange('2026-12-18', '2026-12-18'), '18 December 2026')
  assert.equal(longRange('2026-11-28', '2026-12-04'), '28 November to 4 December 2026')
})

test('nothing to show when there is no spending money at all', () => {
  assert.equal(hasSpending(null), false)
  assert.equal(hasSpending({ in_kobo: 0, held_kobo: 0, to_return_kobo: 0, returned_kobo: 0, not_received_kobo: 0 }), false)
  assert.equal(hasSpending(sp), true)
})

test('four cards that point at a section, and four sections with totals', () => {
  const s = spendingSheet(sp)
  assert.deepEqual(s.cards.map((c) => c.value), ['₦120,000', '₦70,000', '₦50,000', '₦41,000'])
  const ids = s.sections.map((x) => x.id)
  assert.ok(s.cards.every((c) => ids.includes(c.section)))
  assert.deepEqual(ids, ['in-by-day', 'paid-into', 'held', 'returned'])
  assert.equal(s.sections[0].rows.length, 1)                                   // days with no top-up are left out
  assert.equal(s.sections[0].rows[0].mid, '₦70,000'); assert.equal(s.sections[0].rows[0].value, '₦50,000')
  assert.equal(s.sections[2].rows[0].label, 'Ada Obi · Room 204'); assert.equal(s.sections[2].rows[1].label, 'and 2 more guests')
  assert.equal(s.sections[3].tone, 'owed'); assert.equal(s.sections[3].total, '₦50,000')
})
