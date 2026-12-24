// node src/modules/hospitality/stockImportLogic.test.mjs
import assert from 'node:assert/strict'
import { typeValue, dishesLast, editRow, shownRows, saveable, chunk, doneText, problemCsv, tidyNumber, levelBox, levelWords, lowSource, sameUnit, PAGE } from './stockImportLogic.js'

assert.equal(typeValue('drinks'), 'Drink'); assert.equal(typeValue(' Room Supplies '), 'Room supply'); assert.equal(typeValue('Kitchen'), 'Ingredient'); assert.equal(typeValue('Dish'), 'Dish'); assert.equal(typeValue('shop item'), 'Shop item'); assert.equal(typeValue('other sellable'), 'Shop item'); assert.equal(typeValue('Meal'), 'Dish'); assert.equal(typeValue(null), '')
assert.deepEqual(dishesLast([{ n: 1, type: 'dish' }, { n: 2, type: 'Drink' }, { n: 3, type: 'Dish' }, { n: 4, type: 'Ingredient' }]).map((r) => r.n), [2, 4, 1, 3])

const rows = [{ n: 2, name: 'Rice' }, { n: 3, name: 'Beer' }, { n: 4, name: 'Dish' }]
const next = editRow(rows, 3, 'name', 'Star')
assert.equal(next[1].name, 'Star'); assert.equal(rows[1].name, 'Beer'); assert.equal(next[0], rows[0])        // only that row is new, the old array is untouched

const checks = [{ status: 'ok' }, { status: 'check' }, { status: 'fix' }]
assert.deepEqual(saveable(rows, checks).map((r) => r.n), [2, 3])
assert.equal(shownRows(rows, checks, false, 1).total, 3); assert.deepEqual(shownRows(rows, checks, true, 1).part.map((x) => x.row.n), [3, 4])
const many = Array.from({ length: 60 }, (_, i) => ({ n: i + 2 })); const manyChecks = many.map(() => ({ status: 'ok' }))
assert.equal(shownRows(many, manyChecks, false, 1).part.length, PAGE); assert.equal(shownRows(many, manyChecks, false, 3).part.length, 10); assert.equal(shownRows(many, manyChecks, false, 99).page, 3)
assert.equal(shownRows([], [], false, 1).last, 1)
assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]); assert.deepEqual(chunk([], 2), [])

assert.equal(doneText({ created: 4, skipped: 1 }), '4 items added, 1 row skipped.'); assert.equal(doneText({ created: 1, stocked: 2 }), '1 item added, 2 items had stock added.'); assert.equal(doneText({}), 'Nothing was imported.'); assert.equal(doneText({ created: 2, menu: 3 }), '2 items added, 3 menu items added.'); assert.equal(doneText({ menu: 1 }), '1 menu item added.')

const csv = problemCsv([{ n: 2, name: 'A "x"', type: 'Drink' }, { n: 3, name: 'B' }], [{ status: 'fix', messages: [{ text: 'Name is odd.' }, { text: 'Fix it.' }] }, { status: 'ok', messages: [] }])
assert.ok(csv.startsWith('\uFEFF"Row in file"')); assert.ok(csv.includes('"A ""x"""') && csv.includes('"Name is odd. Fix it."')); assert.equal(csv.trim().split('\r\n').length, 2)

assert.equal(tidyNumber('1,2a.5.6'), '12.56'); assert.equal(tidyNumber(''), '')
assert.deepEqual(levelBox(24, 'pcs'), ['24', 'pcs']); assert.deepEqual(levelBox(5000, 'g'), ['5', 'kg']); assert.deepEqual(levelBox(500, 'g'), ['500', 'g']); assert.deepEqual(levelBox(2500, 'ml'), ['2.5', 'l']); assert.deepEqual(levelBox(null, 'ml'), ['', 'l'])
assert.equal(levelWords(24, 'pcs'), '24 pieces'); assert.equal(levelWords(5000, 'g'), '5 kg'); assert.equal(levelWords(1500, 'ml'), '1.5 L'); assert.equal(levelWords(null, 'g'), '')

assert.equal(lowSource({ low_at: null, low_eff: 24, low_group: 'Beer', unit: 'pcs' }).text, 'Using the Beer level (24 pieces). Type a number here to set one for this item only.')
assert.equal(lowSource({ low_at: 2, group_level: 6, low_group: 'Spirits', unit: 'pcs' }).text, 'This item has its own number. The Spirits level is 6 pieces.')
assert.equal(lowSource({ low_at: 2, group_level: null, unit: 'pcs' }).kind, 'own'); assert.equal(lowSource({ low_at: null, low_eff: null, unit: 'pcs' }).kind, 'none')
assert.ok(sameUnit([{ unit: 'pcs' }, { unit: 'pcs' }]) && !sameUnit([{ unit: 'pcs' }, { unit: 'g' }]) && sameUnit([]))
console.log('stockImportLogic: all passed')
