import assert from 'node:assert/strict'
import { editRow, shownRows, saveable, chunkByProduct, doneText, problemCsv, tidyNumber } from './inventoryImportLogic.js'

const rows = Array.from({ length: 7 }, (_, i) => ({ n: i + 2, name: `P${i % 3}`, size: '', qty: '1' }))
assert.equal(editRow(rows, 3, 'qty', '9').find((r) => r.n === 3).qty, '9')
assert.equal(rows.find((r) => r.n === 3).qty, '1')
const checks = rows.map((_r, i) => ({ status: i === 1 ? 'fix' : i === 2 ? 'check' : 'ok' }))
assert.equal(shownRows(rows, checks, true, 1).total, 2)
assert.equal(shownRows(rows, checks, false, 99).page, 1)
assert.equal(saveable(rows, checks).length, 6)
// a product's rows stay together
const many = [...Array(5).keys()].flatMap((p) => Array.from({ length: 4 }, (_, k) => ({ n: p * 4 + k, name: `Prod ${p}` })))
const parts = chunkByProduct(many, 10)
assert.deepEqual(parts.map((p) => p.length), [8, 8, 4])
parts.forEach((p) => assert.equal(new Set(p.map((r) => r.name)).size, p.length / 4))
assert.equal(chunkByProduct([{ name: 'A' }, { name: 'a' }], 1).length, 1)
assert.equal(doneText({}), 'Nothing was imported.')
assert.equal(doneText({ created: 2, stocked: 1, failed: 1 }), '2 products added, 1 stock line received, 1 row failed.')
assert.ok(problemCsv([{ n: 4, name: 'X, "y"' }], [{ status: 'fix', messages: [{ text: 'Bad.' }] }]).includes('"X, ""y"""'))
assert.equal(problemCsv(rows, checks.map(() => ({ status: 'ok' }))).trim().split('\n').length, 1)
assert.equal(tidyNumber('₦1,200.5abc'), '₦1,200.5')
console.log('inventoryImportLogic: all passed')
