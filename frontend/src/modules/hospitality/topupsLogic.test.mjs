import test from 'node:test'
import assert from 'node:assert/strict'
import { standing, cards, toCsv, emptyText } from './topupsLogic.js'

test('a transfer the guest says is paid reads as such, with or without a receipt photo', () => {
  assert.deepEqual(standing({ stage: 'waiting', claimed: true, has_proof: true, reference: 'BK-7K2M9Q' }), { pill: 'Guest says paid', tone: 'warn', sub: 'Receipt attached · BK-7K2M9Q' })
  assert.equal(standing({ stage: 'waiting', claimed: true, has_proof: false, reference: 'BK-1' }).sub, 'No receipt photo · BK-1')
  assert.equal(standing({ stage: 'waiting', claimed: false }).pill, 'Waiting for the money')
})

test('received shows who confirmed and the receipt, a card top-up says it was paid by card', () => {
  assert.equal(standing({ stage: 'received', confirmed_by: 'Ifeoma', receipt: 'R-004151', method: 'bank_transfer' }).sub, 'Confirmed by Ifeoma · R-004151')
  assert.equal(standing({ stage: 'received', method: 'card', receipt: 'R-004182' }).sub, 'Paid by card · R-004182')
})

test('not received shows the reason, returned says what is still to give back', () => {
  assert.equal(standing({ stage: 'not_received', reason: 'Not in our bank' }).sub, '“Not in our bank”')
  assert.equal(standing({ stage: 'not_received' }).sub, 'Never confirmed by the desk')
  const due = standing({ stage: 'returned', to_return_kobo: 5000000 })
  assert.equal(due.pill, 'To return'); assert.match(due.sub, /₦50,000 to give back/)
  assert.equal(standing({ stage: 'returned', to_return_kobo: 0, refunded_kobo: 5000000 }).pill, 'Returned')
})

test('the four cards', () => {
  const c = cards({ waiting_kobo: 15000000, waiting_count: 2, claimed_count: 1, today_kobo: 27000000, today_card_kobo: 7000000, today_transfer_kobo: 20000000, week_kobo: 164000000, held_kobo: 41000000 })
  assert.deepEqual(c.map((x) => x.value), ['₦150,000', '₦270,000', '₦1,640,000', '₦410,000'])
  assert.equal(c[0].sub, '2 transfers · 1 say paid'); assert.equal(c[1].sub, 'Card ₦70,000 · Transfer ₦200,000')
  assert.equal(cards({})[0].sub, 'Nothing waiting')
})

test('the download keeps commas and quotes safe', () => {
  const csv = toCsv([{ when: '2026-12-18T10:00:00Z', guest_name: 'Ada "A" Obi, Jr', guest_phone: '0803', unit_number: '204', how: 'Card', amount_kobo: 2000000, stage: 'received', reference: 'TU-1', receipt: 'R-1' }])
  const [head, line] = csv.split('\r\n')
  assert.match(head, /^"When","Guest"/); assert.ok(line.includes('"Ada ""A"" Obi, Jr"')); assert.ok(line.includes(',"20000",'))
})

test('every tab has an empty message', () => { for (const t of ['waiting', 'received', 'not_received', 'returned']) assert.ok(emptyText(t).length > 10) })
