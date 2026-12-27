import test from 'node:test'
import assert from 'node:assert/strict'
import { missingBank, wantAccounts, accountsWanted, clearWanted } from './bankLogic.js'

const P = [{ id: 'a', name: 'Annex' }, { id: 'b', name: 'Refinery Road' }]

test('a branch with only a POS terminal or a retired account is still missing a bank account', () => {
  const got = missingBank(P, [[{ kind: 'pos', active: true }], [{ kind: 'bank', active: false }]])
  assert.deepEqual(got.map((p) => p.id), ['a', 'b'])
  assert.deepEqual(missingBank(P, [[{ kind: 'bank', active: true }], null]), [])
})

test('the wish to open Payment accounts is kept until cleared', () => {
  wantAccounts()
  assert.equal(accountsWanted(), true)
  clearWanted()
  assert.equal(accountsWanted(), false)
})
