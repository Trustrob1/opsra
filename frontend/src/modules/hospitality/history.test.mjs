import test from 'node:test'
import assert from 'node:assert/strict'
import { timeline } from './history.js'

const money = (k) => `N${k / 100}`

test('newest first, grouped by day, with who, the rooms and the amount', () => {
  const g = timeline([
    { id: '1', kind: 'created', created_at: '2026-12-02T10:00:00', by_name: 'Ada' },
    { id: '2', kind: 'moved', created_at: '2026-12-09T11:00:00', from_room: '102', to_room: 'C101' },
    { id: '3', kind: 'advance_taken', created_at: '2026-12-09T12:00:00', detail: { amount_kobo: 5000000 } },
  ], money)
  assert.equal(g.length, 2)
  assert.deepEqual(g[0].items.map((x) => x.title), ['Advance taken', 'Room changed'])
  assert.deepEqual(g[0].items[1].change, ['102', 'C101'])
  assert.ok(g[0].items[0].meta.includes('N50000'))
  assert.ok(g[1].items[0].meta.includes('Ada'))
})

test('an unknown event still reads as words, and a move without room numbers has no tags', () => {
  const g = timeline([{ id: '1', kind: 'moved', created_at: '2026-12-09T11:00:00' }, { id: '2', kind: 'new_thing', created_at: '2026-12-09T12:00:00' }], money)
  assert.equal(g[0].items[0].title, 'new thing')
  assert.equal(g[0].items[1].change, null)
})
