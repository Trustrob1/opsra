import test from 'node:test'
import assert from 'node:assert/strict'
import { nextTripStep } from './tripLogic.js'

test('a driver moves through accept, on the way, picked up, finished', () => {
  assert.deepEqual(nextTripStep('sent'), { next: 'accept', label: 'Accept this trip', canDecline: true })
  assert.equal(nextTripStep('accepted').next, 'on_way')
  assert.equal(nextTripStep('on_way').next, 'picked_up')
  assert.equal(nextTripStep('picked_up').next, 'done')
  assert.equal(nextTripStep('picked_up').canDecline, false)         // once the guest is in the car, only the hotel can change it
  assert.equal(nextTripStep(undefined).next, 'accept')
})
