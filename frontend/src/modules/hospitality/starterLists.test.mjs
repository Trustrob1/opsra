// node src/modules/hospitality/starterLists.test.mjs
import assert from 'node:assert/strict'
import { STARTER_GROUPS, STARTER_COUNT, starterKey, starterRows, tickedIn, setGroup } from './starterLists.js'

assert.ok(STARTER_COUNT > 50)
const names = new Set()
STARTER_GROUPS.forEach((g) => g.items.forEach(([name, unit]) => {
  assert.ok(!names.has(name.toLowerCase()), `duplicate ${name}`); names.add(name.toLowerCase())
  assert.ok(['pcs', 'kg', 'g', 'L', 'ml'].includes(unit)); assert.ok(name.length <= 80)
  if (g.type === 'Other sellable') assert.equal(unit, 'pcs')                                 // things you resell are counted in pieces
}))
const kitchen = STARTER_GROUPS[0]; const bar = STARTER_GROUPS[1]
assert.deepEqual(starterRows({}), [])
const rows = starterRows({ [starterKey(kitchen, 'Rice')]: true, [starterKey(bar, 'Bottled water')]: true, 'nope:Nothing': true })
assert.equal(rows.length, 2); assert.deepEqual(rows.map((r) => r.n), [2, 3])
assert.equal(rows[0].type, 'Ingredient'); assert.equal(rows[0].unit, 'kg'); assert.equal(rows[0].qty, ''); assert.equal(rows[1].type, 'Drink')
assert.equal(tickedIn(kitchen, setGroup({}, kitchen, true)), kitchen.items.length)
const all = setGroup({}, bar, true); assert.equal(tickedIn(bar, setGroup(all, bar, false)), 0); assert.equal(Object.keys(all).length, bar.items.length)
assert.equal(Object.keys(setGroup({ a: true }, bar, false)).length, 1)                       // other ticks are kept, input not changed
console.log('starterLists: all passed')
