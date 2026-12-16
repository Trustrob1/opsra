import test from 'node:test'
import assert from 'node:assert/strict'
import { jobOf, canDecline, stayText, byJob, cleanerGroups, everyText } from './stayoverLogic.js'

const u = (id, source, status = 'open', extra = {}) => ({ id, number: id, task: source ? { source, status } : null, ...extra })

test('the kind of clean comes from the live job', () => {
  assert.equal(jobOf(u('1', 'stayover')), 'stayover')
  assert.equal(jobOf(u('2', 'checkout', 'cleaning')), 'checkout')
  assert.equal(jobOf(u('3', 'manual')), '')
  assert.equal(jobOf(u('4', 'stayover', 'done')), '')
  assert.equal(jobOf(u('5', null)), '')
})
test('only a stay-over job that has not started can be declined', () => {
  assert.equal(canDecline(u('1', 'stayover')), true)
  assert.equal(canDecline(u('2', 'stayover', 'cleaning')), false)
  assert.equal(canDecline(u('3', 'checkout')), false)
  assert.equal(canDecline(u('4', null)), false)
})
test('a staying guest reads as name and night', () => {
  assert.equal(stayText({ stay: { guest_name: 'Mrs Obi', night: 3 } }), 'Mrs Obi · night 3')
  assert.equal(stayText({ stay: null }), '')
})
test('filters by kind of clean, and declined rooms', () => {
  const list = [u('1', 'stayover'), u('2', 'checkout'), u('3', null, 'open', { declined_today: true })]
  assert.deepEqual(byJob(list, 'all').length, 3)
  assert.deepEqual(byJob(list, 'stayover').map((x) => x.id), ['1'])
  assert.deepEqual(byJob(list, 'checkout').map((x) => x.id), ['2'])
  assert.deepEqual(byJob(list, 'declined').map((x) => x.id), ['3'])
})
test('the cleaner sees check-out rooms first, then stay-overs, and no headings when there are no stay-overs', () => {
  const g = cleanerGroups([u('1', 'stayover'), u('2', 'checkout'), u('3', 'stayover')])
  assert.deepEqual(g.map(([h, l]) => [h, l.map((x) => x.id)]), [['Check-out first', ['2']], ['Stay-over', ['1', '3']]])
  assert.deepEqual(cleanerGroups([u('2', 'checkout')]).map(([h]) => h), [''])
  assert.deepEqual(cleanerGroups([u('1', 'stayover')]).map(([h]) => h), ['Stay-over'])
})
test('the every-days line', () => {
  assert.equal(everyText(1), 'Every morning.')
  assert.equal(everyText('2'), 'Every 2 days after the guest arrives.')
})
