import test from 'node:test'
import assert from 'node:assert/strict'
import { fillHeight } from './fillLogic.js'

test('takes what is left of the screen', () => { assert.equal(fillHeight(900, 300, 400), 584) })
test('never gets too short to use', () => { assert.equal(fillHeight(600, 450, 400), 400) })
