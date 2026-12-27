import { test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

type ActivityEvent = {
  id: string
  type: 'trx_claim' | 'fitness_reward' | 'adjustment' | 'conversion'
  status: 'submitted' | 'applied' | 'pending' | 'completed'
  created_at: number
  completed_at: number | null
  hp_amount: number
  ai_credits?: number
  reward_units?: number
  payout_id?: string
  payout_confirmation?: 'not_tracked'
}

test('HP activity renders submitted payouts and completed conversions with honest status copy', () => {
  const { default: HpActivity } = require('../src/components/HpActivity') as {
    default: React.ComponentType<{ events: ActivityEvent[] }>
  }
  const html = renderToStaticMarkup(React.createElement(HpActivity, {
    events: [
      {
        id: 'ledger-claim', type: 'trx_claim', status: 'submitted', created_at: 1_700_000_000_000,
        completed_at: null, hp_amount: 1_000, reward_units: 10_000, payout_confirmation: 'not_tracked',
      },
      {
        id: 'redemption-one', type: 'conversion', status: 'completed', created_at: 1_700_000_100_000,
        completed_at: 1_700_000_100_000, hp_amount: 250, ai_credits: 250,
      },
    ],
  }))

  assert.match(html, /HP activity/)
  assert.match(html, /Payout submitted/)
  assert.match(html, /Provider confirmation not tracked/)
  assert.match(html, /1,000 HP/)
  assert.match(html, /Completed/)
  assert.match(html, /250 HP/)
  assert.match(html, /250 AI credits/)
})

test('HP recovery renders linked wallet selection and an explicit current-wallet link action', () => {
  const { default: HpWalletRecovery } = require('../src/components/HpWalletRecovery') as {
    default: React.ComponentType<{
      linkedWallets: Array<{ id: string; balance_hp: number; linked_at: number }>
      selectedWalletId: string
      hasBrowserWallet: boolean
      onSelect: (id: string) => void
      onLink: () => void
    }>
  }
  const html = renderToStaticMarkup(React.createElement(HpWalletRecovery, {
    linkedWallets: [{ id: 'wallet-a', balance_hp: 500, linked_at: 1 }],
    selectedWalletId: 'wallet-a',
    hasBrowserWallet: false,
    onSelect: () => {},
    onLink: () => {},
  }))
  assert.match(html, /Recovery wallet/)
  assert.match(html, /wallet-a/)
  assert.match(html, /500 HP/)
  assert.match(html, /Total linked HP/)

  const linkHtml = renderToStaticMarkup(React.createElement(HpWalletRecovery, {
    linkedWallets: [], selectedWalletId: '', hasBrowserWallet: true, onSelect: () => {}, onLink: () => {},
  }))
  assert.match(linkHtml, /Link current wallet/)
})

test('HP guidance explains the wallet terms and recovery FAQ', () => {
  const { default: HpGuidance } = require('../src/components/HpGuidance') as {
    default: React.ComponentType
  }
  const html = renderToStaticMarkup(React.createElement(HpGuidance))
  assert.match(html, /HP terms/)
  assert.match(html, /separate points balance/)
  assert.match(html, /Conversion is optional/)
  assert.match(html, /HP FAQ/)
  assert.match(html, /another device/)
})

test('HP conversion success links directly to the existing chat spending flow', () => {
  const { default: HpConversionSuccess } = require('../src/components/HpConversionSuccess') as {
    default: React.ComponentType<{ hpAmount: number; aiCredits: number; aiBalance: number }>
  }
  const html = renderToStaticMarkup(React.createElement(
    MemoryRouter,
    null,
    React.createElement(HpConversionSuccess, { hpAmount: 250, aiCredits: 250, aiBalance: 350 }),
  ))
  assert.match(html, /250 HP converted to 250 AI credits/)
  assert.match(html, /New AI balance: 350 credits/)
  assert.match(html, /href="\/chat"/)
  assert.match(html, /Use AI credits in chat/)
})
