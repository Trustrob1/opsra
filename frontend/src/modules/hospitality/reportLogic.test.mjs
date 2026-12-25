// run: node --test src/modules/hospitality/reportLogic.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

register('data:text/javascript,export async function resolve(s,c,n){try{return await n(s,c)}catch(e){if(s.startsWith("."))return n(s+".js",c);throw e}}')
const { change, share, channels } = await import('./reportLogic.js')
const { channelTotals, byChannel, toCsv } = await import('./bookingsLogic.js')

test('change against the period before', () => {
  assert.deepEqual(change(112, 100), { up: true, text: '12%' })
  assert.deepEqual(change(4.6, 5.7, true), { up: false, text: '1.1 points' })
  assert.equal(change(100, 0), null)
})
test('a small share never reads as zero', () => {
  assert.equal(share(550000, 124170000), '0.4%')
  assert.equal(share(123500000, 124170000), '99.5%')
})
test('every channel is listed, biggest first', () => {
  const c = channels([{ source: 'phone', nights: 4, revenue_kobo: 500 }, { source: 'walk_in', nights: 1, revenue_kobo: 100 }])
  assert.equal(c.length, 5)
  assert.equal(c[0].label, 'Phone')
  assert.equal(c[0].width, 100)
})
test('channel totals leave out cancelled money, and the download cannot run formulas', () => {
  const rows = [{ source: 'whatsapp', status: 'checked_out', total_kobo: 100 }, { source: 'whatsapp', status: 'cancelled', total_kobo: 900 }, { source: null, status: 'confirmed', total_kobo: 5 }]
  const t = Object.fromEntries(channelTotals(rows).map((x) => [x.key, x]))
  assert.equal(t.whatsapp.count, 2)
  assert.equal(t.whatsapp.total_kobo, 100)
  assert.equal(byChannel(rows, 'staff').length, 1)
  assert.ok(toCsv(['Guest'], [['=SUM(A1)']]).includes(`"'=SUM(A1)"`))
})

const { attention } = await import('./attention.js')
test('attention: overstays first, unpaid departures open their bill, quiet when there is nothing', () => {
  assert.deepEqual(attention({ needs_decision: [], stock: { out: 0, expiring: 0, items: [] } }, String, String), [])
  const list = attention({
    needs_decision: [{ kind: 'stock', text: 'Short' }, { kind: 'overstay', text: 'Late' }],
    left_owing: [{ reservation_id: 'r1', guest_name: 'Ada', balance_kobo: 500, room: '101', allowed_by: 'Boss', reason: 'company', at: '2026-12-01T10:00' }],
    stock: { out: 1, expiring: 0, items: [{ label: 'Soap' }] },
  }, (k) => `N${k}`, (v) => v)
  assert.deepEqual(list.map((x) => x.key), ['overstay-Late', 'left-r1', 'stock-Short', 'stock-alerts'])
  assert.equal(list[1].text, 'Ada left owing N500 (room 101).')
  assert.equal(list[1].params.open, 'r1')
})
