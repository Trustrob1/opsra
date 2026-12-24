import assert from 'node:assert/strict'
import { stepList } from './uploadStepsLogic.js'

const g = [{ label: 'Stock', count: 182 }, { label: 'Dishes', count: 122 }, { label: 'None', count: 0 }]
assert.deepEqual(stepList(g, 0).map((s) => [s.state, s.done]), [['now', 0], ['wait', 0]])
assert.deepEqual(stepList(g, 100).map((s) => [s.state, s.done]), [['now', 100], ['wait', 0]])
assert.deepEqual(stepList(g, 182).map((s) => [s.state, s.done]), [['done', 182], ['now', 0]])
assert.deepEqual(stepList(g, 304).map((s) => [s.state, s.done]), [['done', 182], ['done', 122]])
console.log('uploadStepsLogic: ok')
