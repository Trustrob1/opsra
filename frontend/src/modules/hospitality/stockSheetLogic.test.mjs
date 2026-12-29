import { test } from 'node:test'
import assert from 'node:assert'
import { columnsFor, shown, signed, level, money, printPage } from './stockSheetLogic.js'

const row = (o) => ({ label: 'Trophy', unit: 'pcs', opening: 0, current: 1, received: 3, moved_out: 0, sold: -2, free: 0, used: 0, damaged: 0, adjusted: 0, sold_value: 3600, moved: true, ...o })

test('figures read with a sign and a unit', () => {
  assert.strictEqual(signed(3, 'pcs'), '+3')
  assert.strictEqual(signed(-1500, 'ml'), '−1.5 L')
  assert.strictEqual(signed(0, 'pcs'), '0')
  assert.strictEqual(level(-2, 'pcs'), '−2')
  assert.strictEqual(money(null), '—')
})

test('Used shows only when something was used; the moved filter and search work', () => {
  assert.ok(!columnsFor([row()]).some(([k]) => k === 'used'))
  assert.ok(columnsFor([row({ used: -1 })]).some(([k]) => k === 'used'))
  const rows = [row(), row({ label: 'Malt', moved: false })]
  assert.strictEqual(shown(rows, { only: 'moved', q: '' }).length, 1)
  assert.strictEqual(shown(rows, { only: 'all', q: 'mal' }).length, 1)
})

test('the printed page escapes item names', () => {
  const html = printPage({ place_name: 'Front desk', date: '2026-12-29', today: '2026-12-29', sold_value: 3600 }, [row({ label: '<b>x</b>' })])
  assert.ok(html.includes('&lt;b&gt;x') && !html.includes('<b>x'))
})
