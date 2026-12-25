import test from 'node:test'
import assert from 'node:assert/strict'
import { view, hide } from './alertsLogic.js'
import { attention } from './attention.js'

const item = (key, group = 'money', size = 1) => ({ key, group, size })

test('a hidden alert stays away today, returns tomorrow or when it grows', () => {
  const a = item('a', 'money', 5)
  const h = hide({}, a, '2026-12-25')
  assert.equal(view([a], h, '2026-12-25').total, 0)
  assert.equal(view([a], h, '2026-12-25').hidden, 1)
  assert.equal(view([item('a', 'money', 3)], h, '2026-12-25').total, 0)
  assert.equal(view([item('a', 'money', 8)], h, '2026-12-25').total, 1)
  assert.equal(view([a], h, '2026-12-26').total, 1)
})

test('four show first; groups filter; an emptied group falls back to all', () => {
  const items = ['a', 'b', 'c', 'd', 'e', 'f'].map((k, i) => item(k, i < 5 ? 'money' : 'stock'))
  const v = view(items, {}, 'd')
  assert.equal(v.shown.length, 4)
  assert.equal(v.more, 2)
  assert.equal(view(items, {}, 'd', 'all', true).shown.length, 6)
  assert.equal(view(items, {}, 'd', 'stock').shown.length, 1)
  assert.equal(view(items, {}, 'd', 'rooms').group, 'all')
})

test('dishes without a recipe become one row, added up across days', () => {
  const n = (name, size, day) => ({ kind: 'no_recipe', name, size, day, text: 'x', menu_item_id: name })
  const out = attention({ needs_decision: [n('Egg sauce', 2, '1'), n('Fried beef', 1, '1'), n('Egg sauce', 1, '2')] }, String, String)
  assert.equal(out.length, 1)
  assert.equal(out[0].sub, 'Egg sauce ×3 · Fried beef ×1')
  assert.equal(out[0].size, 4)
})
