import test from 'node:test'
import assert from 'node:assert/strict'
import { toKoboOrNull, nairaText, toDraft, fromDraft, badMoney, mergeRows, toBranchDraft, fromBranchDraft, badPercent, newBranch, branchTitle } from './setupPlan.js'

test('money is read as typed, and never invented', () => {
  assert.equal(toKoboOrNull('35,000'), 3500000)
  assert.equal(toKoboOrNull('₦ 1500.50'), 150050)
  assert.equal(toKoboOrNull(''), null)
  assert.equal(toKoboOrNull('about 20k'), null)
  assert.equal(nairaText(3500000), '35,000')
  assert.equal(nairaText(null), '')
})

test('a row goes to the inputs and back unchanged', () => {
  const row = { name: 'Standard', count: 12, start: null, max_guests: 2, price_kobo: 3500000, deposit_kobo: null }
  assert.deepEqual(fromDraft(toDraft(row)), row)
  assert.equal(badMoney({ price_kobo: '12x' }), true)
  assert.equal(badMoney({ price_kobo: '' }), false)
})

test('a file adds lines, updates same names and never wipes a typed price', () => {
  const blank = { name: '', category: '', outlet: 'restaurant', price_kobo: '' }
  const current = [{ ...blank }, { ...blank, name: 'Tea', price_kobo: '500' }]
  const out = mergeRows(current, [{ name: 'tea', price_kobo: null, outlet: 'bar', category: '' }, { name: 'Rice', price_kobo: 450000, outlet: 'restaurant', category: 'Mains' }], blank)
  assert.equal(out.length, 2)
  assert.deepEqual([out[0].price_kobo, out[0].outlet], ['500', 'bar'])
  assert.equal(out[1].price_kobo, '4,500')
})

test('a branch goes to the inputs and back, and an empty discount stays unanswered', () => {
  const branch = { ...newBranch([]), name: 'Wuse', room_types: [{ name: 'Studio', count: 3, start: null, max_guests: 2, price_kobo: null, deposit_kobo: null }] }
  const saved = fromBranchDraft(toBranchDraft({ ...branch, discount_limit_pct: null }))
  assert.equal(saved.discount_limit_pct, null)
  assert.equal(fromBranchDraft(toBranchDraft({ ...branch, discount_limit_pct: 0 })).discount_limit_pct, 0)
  assert.deepEqual(saved.room_types, branch.room_types)
  assert.equal(badPercent({ discount_limit_pct: 'ten' }), true)
  assert.equal(badPercent({ discount_limit_pct: '101' }), true)
  assert.equal(badPercent({ discount_limit_pct: '' }), false)
})

test('a new branch gets a free id, and one branch is named after the hotel', () => {
  assert.equal(newBranch([{ id: 'b1' }, { id: 'b3' }]).id, 'b2')
  assert.equal(branchTitle({ hotel: { name: 'Palm Court' }, branches: [{ name: '' }] }, 0), 'Palm Court')
  assert.equal(branchTitle({ hotel: { name: 'Palm Court' }, branches: [{ name: 'A' }, { name: '' }] }, 1), 'Branch 2')
})

test('a price for a place: empty means the normal price, "not sold" keeps no number', async () => {
  const { toPriceMap, fromPriceMap, badPlacePrice, priceKey, sellersFor } = await import('./setupPlan.js')
  const rows = [{ branch: 'b1', point: 'Lounge', item: 'Water', price_kobo: 80000, not_sold: false }]
  const map = toPriceMap(rows)
  assert.deepEqual(fromPriceMap(map), rows)
  const key = priceKey('b1', 'Lounge', 'Water')
  assert.deepEqual(fromPriceMap({ [key]: { ...map[key], price: '' } }), [])
  assert.deepEqual(fromPriceMap({ [key]: { ...map[key], not_sold: true } }), [{ ...rows[0], price_kobo: null, not_sold: true }])
  assert.equal(badPlacePrice({ [key]: { ...map[key], price: 'eight' } }), true)
  assert.deepEqual(sellersFor({ staff: [{ email: 'a', job: 'Cashier', branch: '' }, { email: 'b', job: 'Cleaner' }, { email: 'c', job: 'Waiter', branch: 'b2' }] }, 'b1').map((p) => p.email), ['a'])
})

test('file prices join the typed ones, and stock drinks can be priced at a place', async () => {
  const m = await import('./setupPlan.js')
  const had = m.toPriceMap([{ branch: 'b1', point: 'Lounge', item: 'Water', price_kobo: 80000 }])
  const all = m.mergePlacePrices(had, [{ branch: 'b1', point: 'Lounge', item: 'Yam', not_sold: true }])
  assert.equal(m.fromPriceMap(all).length, 2)
  const list = m.sellable({ menu: [{ name: 'Water', price_kobo: 1 }], stock: [{ name: 'water', kind: 'drink', sell_price_kobo: 5 }, { name: 'Malt', kind: 'drink', sell_price_kobo: 5 }, { name: 'Rice', kind: 'ingredient', sell_price_kobo: 5 }] })
  assert.deepEqual(list.map((x) => x.name), ['Water', 'Malt'])
  assert.equal(m.changeText({ kind: 'price', item: 'Water', old_kobo: 50000, new_kobo: 60000 }), 'Water: ₦500 becomes ₦600')
  assert.equal(m.changeText({ kind: 'place', item: 'Yam', place: 'Lounge', not_sold: true }), 'Yam at Lounge: not sold there')
  assert.equal(m.changeText({ kind: 'rooms', item: 'Std', old_count: 2, new_count: 5 }), 'Std: 2 rooms becomes 5')
})
