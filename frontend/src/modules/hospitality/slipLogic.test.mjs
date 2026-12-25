import { test } from 'node:test'
import assert from 'node:assert/strict'
import { requestSlip, receivedSlip, sentSlip, moveSlip, byMove } from './slipLogic.js'
import { countRows } from './storeLogic.js'

const line = (n, req, who) => ({ request_id: req, line_id: n, label: n, place: 'bar', asked_by: who, asked_at: '2026-12-25T20:00:00Z', asked_label: '12 pcs', status: 'waiting' })

test('one request and a pick list', () => {
  const one = requestSlip({ hotel: 'Kcee <Homes>', lines: [line('Water', 'a', 'Bridget')], placeName: () => 'Bar' })
  assert.match(one, /STOCK REQUEST</)
  assert.match(one, /Kcee &lt;Homes&gt;/)
  assert.match(one, /Asked by: Bridget/)
  const all = requestSlip({ paper: 58, hotel: 'K', lines: [line('Water', 'a', 'Bridget'), line('Beer', 'b', 'Faith')], placeName: () => 'Bar' })
  assert.match(all, /TO PICK/)
  assert.match(all, /size:58mm/)
  assert.match(all, /Faith/)
})

test('sent and received slips, with a shortage', () => {
  const delivery = { sent_by: 'Trust', lines: [{ line_id: '1', label: 'Beer', unit: 'pcs', sent: 8, sent_label: '8 pcs' }] }
  assert.match(sentSlip({ hotel: 'K', delivery }), /STOCK SENT/)
  const got = { 1: '7' }
  const { rows } = countRows(delivery.lines, got, 'broken')
  const out = receivedSlip({ hotel: 'K', delivery, rows, got, why: 'broken' })
  assert.match(out, /Short: Beer 1 pcs/)
  assert.match(out, /Reason: broken/)
})

test('history rows of one request print together', () => {
  const r = (id, group, item) => ({ id, group, item, from: 'Main', to: 'Desk', at: '2026-12-25T20:00:00Z', sent_label: '2 pcs', sent_by: 'Trust' })
  const moves = byMove([r('1', 'a', 'Water'), r('2', 'a', 'Beer'), r('3', 'b', 'Yoghurt')])
  assert.equal(moves.length, 2)
  assert.equal(moves[0].rows.length, 2)
  assert.equal(moves[0].sent_by, 'Trust')
  assert.match(moveSlip({ hotel: 'K', move: moves[0] }), /Beer/)
})

test('stock moved without a request prints as one delivery', () => {
  const r = (id, at, to = 'Desk') => ({ id, group: null, item: id, from: 'Main', to, at, sent_label: '2 pcs' })
  const moves = byMove([r('a', '2026-12-25T12:16:05Z'), r('b', '2026-12-25T12:15:40Z'), r('c', '2026-12-25T12:15:00Z', 'Bar'), r('d', '2026-12-25T12:14:50Z'), r('e', '2026-12-25T09:00:00Z')])
  assert.deepEqual(moves.map((m) => m.rows.map((x) => x.id)), [['a', 'b', 'd'], ['c'], ['e']])
})
