import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  isFaucetPayEmail,
  maskTrxRecipient,
  normalizeTrxRecipient,
} from '../src/lib/trx-recipient.ts'

test('FaucetPay email recipients are normalized without changing legacy TRON addresses', () => {
  assert.deepEqual(normalizeTrxRecipient('  User+Rewards@Example.COM '), {
    value: 'user+rewards@example.com',
    kind: 'email',
  })
  assert.deepEqual(normalizeTrxRecipient('TWPnFsyZ1v4AAxoZvtWyhdeGaZPbs8Rn7J'), {
    value: 'TWPnFsyZ1v4AAxoZvtWyhdeGaZPbs8Rn7J',
    kind: 'tron',
  })
  assert.equal(normalizeTrxRecipient('not-an-email'), null)
  assert.equal(normalizeTrxRecipient('user@localhost'), null)
  assert.equal(isFaucetPayEmail('user@example.com'), true)
  assert.equal(isFaucetPayEmail('TWPnFsyZ1v4AAxoZvtWyhdeGaZPbs8Rn7J'), false)
})

test('public recipient labels mask email local parts but retain legacy address formatting', () => {
  assert.equal(maskTrxRecipient('person@example.com'), 'p…@example.com')
  assert.equal(maskTrxRecipient('TWPnFsyZ1v4AAxoZvtWyhdeGaZPbs8Rn7J'), 'TWPnFsyZ1v4AAxoZvtWyhdeGaZPbs8Rn7J')
  assert.equal(maskTrxRecipient(''), 'Recipient unavailable')
})
