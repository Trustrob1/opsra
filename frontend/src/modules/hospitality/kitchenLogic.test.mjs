import test from 'node:test'
import assert from 'node:assert/strict'
import { amount, averageAfter, dishSums, menuShown, needs, prepShown, unitFor, makeToday, todayLine, usedText, yieldCheck, historyShown, batchWord } from './kitchenLogic.js'

test('amounts read the way a cook says them', () => {
  assert.equal(amount(5000, 'g'), '5 kg')
  assert.equal(amount(200, 'g'), '200 g')
  assert.equal(amount(1, 'pcs', true), '1 portion')
  assert.equal(amount(2, 'pcs'), '2 pcs')
  assert.equal(unitFor('g', 2000), 'kg')
  assert.equal(unitFor('pcs', 20), 'portion')
})

test('two batches show what is short, and the cost only when every part has one', () => {
  const item = { lines: [{ label: 'Tomatoes', quantity: 5000, in_stock: 9000, cost: 8000 }, { label: 'Pepper', quantity: 1000, in_stock: 3000, cost: 2500 }] }
  assert.deepEqual(needs(item, 2).short, ['Tomatoes'])
  assert.equal(needs(item, 2).total, 21000)
  assert.equal(needs({ lines: [{ label: 'Oil', quantity: 1, in_stock: 5 }] }, 1).total, null)
})

test('dish sums, chips and the average cost', () => {
  const dear = { name: 'Fish', price_kobo: 750000, food_cost_kobo: 420000, recipe: [1], cost_missing: [] }
  const none = { name: 'Plantain', price_kobo: 100000, food_cost_kobo: null, recipe: [1], cost_missing: ['Plantain'] }
  assert.deepEqual(dishSums(dear), { food: 4200, make: 3300, percent: 56, high: true })
  assert.equal(dishSums(none), null)
  assert.deepEqual(menuShown([dear, none], 'high', '', '').map((m) => m.name), ['Fish'])
  assert.deepEqual(menuShown([dear, none], 'missing', '', '').map((m) => m.name), ['Plantain'])
  assert.equal(prepShown([{ name: 'Stew', status: 'past', is_low: true }], 'low', '').length, 1)
  const avg = averageAfter({ unit: 'g', cost_each: 1.6, held_all: 4000 }, '10', 'kg', '2200')
  assert.equal(Math.round(avg.after[0]), 2029)
  assert.equal(avg.before[0], 1600)
  assert.equal(averageAfter({ unit: 'g', cost_each: null, held_all: 0 }, '1', 'kg', '10'), null)
})


test('PREP-2: the menu can be filtered to dishes without a recipe', () => {
  const withIt = { name: 'Rice', recipe: [{}], cost_missing: [] }
  const without = { name: 'Soup', recipe: [], cost_missing: [] }
  assert.deepEqual(menuShown([withIt, without], 'norecipe', '', '').map((m) => m.name), ['Soup'])
})
test('PREP-2: to make today, and the words for it', () => {
  const a = { name: 'Jollof base', on_hand: 0, on_hand_label: '0 portions', make_today: { batches: 2, to: 10, to_label: '10 portions' } }
  const b = { name: 'Stew', on_hand: 9, make_today: null }
  assert.deepEqual(makeToday([a, b]).map((i) => i.name), ['Jollof base'])
  assert.equal(todayLine(a), 'None left · aim for 10 portions')
  assert.equal(todayLine({ ...a, on_hand: 3, on_hand_label: '3 portions' }), '3 portions left · aim for 10 portions')
  assert.equal(batchWord(1), '1 batch')
  assert.equal(batchWord(3), '3 batches')
})
test('PREP-2: where an item is used', () => {
  assert.equal(usedText({ used_in: [] }), 'Not used in a dish yet')
  assert.equal(usedText({ used_in: [{ kind: 'dish' }] }), 'Used in 1 dish')
  assert.equal(usedText({ used_in: [{ kind: 'dish' }, { kind: 'dish' }, { kind: 'prepared' }] }), 'Used in 2 dishes and 1 prepared item')
})
test('PREP-2: the yield check', () => {
  assert.equal(yieldCheck(16, 16, 'pcs'), null)
  assert.equal(yieldCheck(0, 5, 'pcs'), null)
  assert.deepEqual(yieldCheck(16, 14, 'pcs'), { diff: -2, pct: 13, fewer: true, text: '2 portions fewer (13% less)' })
  assert.equal(yieldCheck(16, 17, 'pcs').text, '1 portion more (6% more)')
  assert.equal(yieldCheck(8000, 7000, 'g').text, '1 kg fewer (13% less)')
})
test('PREP-2: history filters', () => {
  const rows = [{ action: 'made', label: 'Stew', what: 'Made 1 batch' }, { action: 'thrown', label: 'Stew', what: 'Thrown away, spoilt', by: 'Ngozi' }]
  assert.equal(historyShown(rows, 'all', '').length, 2)
  assert.deepEqual(historyShown(rows, 'thrown', '').map((r) => r.action), ['thrown'])
  assert.equal(historyShown(rows, 'all', 'ngozi').length, 1)
})

import { suggestNeedsPrep } from './kitchenLogic.js'
test('PREP-3: only a drink counted in pieces starts as ready at once', () => {
  assert.equal(suggestNeedsPrep([{ kind: 'drink', base: 'pcs' }]), false)
  assert.equal(suggestNeedsPrep([{ kind: 'drink', base: 'ml' }]), true)
  assert.equal(suggestNeedsPrep([{ kind: 'drink', base: 'pcs' }, { kind: 'ingredient', base: 'g' }]), true)
  assert.equal(suggestNeedsPrep([]), true)
})
test('PREP-3: the Ready at once filter finds items that need nothing made', () => {
  const menu = [{ name: 'Star beer', recipe: [1], needs_prep: false }, { name: 'Chapman', recipe: [1], needs_prep: true }]
  assert.deepEqual(menuShown(menu, 'ready', '', '').map((m) => m.name), ['Star beer'])
})
