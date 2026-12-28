import { Hono, type Context } from 'hono'
import { centralAuthMiddleware, getCentralUser } from '../lib/middleware'
import { redeemHpForAiCredits } from '../lib/hp-conversion'
import { getHpActivity } from '../lib/hp-activity'
import { getLinkedHpWallet, hpWalletOwner, linkHpWallet, listLinkedHpWallets } from '../lib/hp-links'
import { aiCreditsForHp, findHpWallet, hpAiCreditsPerHp, HP_WALLET_COOKIE } from '../../../../src/lib/hp.ts'
import type { Bindings, Variables } from '../lib/types'

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>()

function noStore(c: { header(name: string, value: string): void }): void {
  c.header('Cache-Control', 'no-store')
}

type HpContext = Context<{ Bindings: Bindings; Variables: Variables }>
type ErrorStatus = 400 | 403 | 409 | 410 | 429 | 500 | 503

/** Per-user and global daily HP → AI conversion ceilings (UTC day). */
export const HP_DAILY_USER_CONVERSION_CAP = 1_000
export const HP_DAILY_GLOBAL_CONVERSION_CAP = 50_000

function error(c: HpContext, status: ErrorStatus, code: string, message: string) {
  noStore(c)
  return c.json({ error: code, message }, status)
}

/**
 * Public, read-only wallet preview. It never requires or creates an AI account;
 * the shared HttpOnly cookie is sufficient to show how much HP is available.
 */
app.get('/api/hp/conversion', async (c) => {
  noStore(c)
  try {
    const wallet = await findHpWallet(c.env.DB, c.req.header('cookie') ?? null)
    return c.json({
      wallet: Boolean(wallet),
      hp_balance: wallet?.balanceHp ?? 0,
      ai_credits_per_hp: hpAiCreditsPerHp(c.env),
    })
  } catch (error) {
    console.error('[hp] conversion preview failed', error)
    return c.json(
      { error: 'hp_unavailable', message: 'The HP wallet is temporarily unavailable. Your TRX claim is not affected.' },
      503,
    )
  }
})

/** Public, wallet-scoped receipt timeline derived from local D1 events. */
app.get('/api/hp/activity', async (c) => {
  noStore(c)
  try {
    const wallet = await findHpWallet(c.env.DB, c.req.header('cookie') ?? null)
    return c.json(await getHpActivity(c.env.DB, wallet))
  } catch (caught) {
    console.error('[hp] activity preview failed', caught)
    return error(c, 503, 'hp_unavailable', 'HP activity is temporarily unavailable. Your TRX claim is not affected.')
  }
})

/** Explicitly link the cookie wallet to the verified AI account. */
app.post('/api/hp/wallet/link', centralAuthMiddleware, async (c) => {
  noStore(c)
  const user = getCentralUser(c)
  if (user.email_verified !== 1) {
    return error(c, 403, 'verification_required', 'Verify your Google email before linking an HP wallet.')
  }
  try {
    const cookieHeader = c.req.header('cookie') ?? ''
    const wallet = await findHpWallet(c.env.DB, cookieHeader || null)
    if (!wallet) {
      if (!cookieHeader.includes(HP_WALLET_COOKIE + '=')) {
        return error(c, 400, 'wallet_required', 'Provide an HP wallet cookie to link.')
      }
      return error(c, 410, 'legacy_wallet_unavailable', 'Cross-property wallet linking is no longer offered.')
    }
    const result = await linkHpWallet(c.env.DB, wallet.id, user.id)
    if (result.status === 'conflict') {
      return error(c, 409, 'wallet_link_conflict', 'This wallet is already linked to another AI account or has another account’s conversion history.')
    }
    return c.json({
      ok: true,
      linked: true,
      wallet_id: result.walletId,
      ai_user_id: result.aiUserId,
      already_linked: result.status === 'already_linked',
    })
  } catch (caught) {
    console.error('[hp] wallet link failed', caught)
    return error(c, 500, 'wallet_link_failed', 'Could not link the HP wallet. Try again; your balance has not been changed.')
  }
})

/** Authenticated linked-wallet overview for recovery on another device. */
app.get('/api/hp/wallet', centralAuthMiddleware, async (c) => {
  noStore(c)
  const user = getCentralUser(c)
  try {
    const wallets = await listLinkedHpWallets(c.env.DB, user.id)
    return c.json({
      wallets: wallets.map((wallet) => ({
        id: wallet.id,
        balance_hp: wallet.balanceHp,
        linked_at: wallet.linkedAt,
      })),
      hp_balance: wallets.reduce((total, wallet) => total + wallet.balanceHp, 0),
    })
  } catch (caught) {
    console.error('[hp] linked wallet overview failed', caught)
    return error(c, 503, 'hp_unavailable', 'Linked wallets are temporarily unavailable.')
  }
})

/** Authenticated receipt timeline for a specifically linked wallet. */
app.get('/api/hp/linked/activity', centralAuthMiddleware, async (c) => {
  noStore(c)
  const user = getCentralUser(c)
  const walletId = c.req.query('wallet_id') ?? ''
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(walletId)) {
    return error(c, 400, 'invalid_wallet', 'Select a valid linked wallet.')
  }
  try {
    const wallet = await getLinkedHpWallet(c.env.DB, walletId, user.id)
    if (!wallet) {
      return error(c, 403, 'wallet_not_linked', 'This wallet is not linked to your AI account.')
    }
    return c.json(await getHpActivity(c.env.DB, wallet))
  } catch (caught) {
    console.error('[hp] linked activity failed', caught)
    return error(c, 503, 'hp_unavailable', 'HP activity is temporarily unavailable.')
  }
})

/** Optional AI redemption: central Google JWT + the anonymous HP wallet cookie. */
app.post('/api/hp/convert', centralAuthMiddleware, async (c) => {
  noStore(c)
  const user = getCentralUser(c)
  if (user.email_verified !== 1) {
    return error(c, 403, 'verification_required', 'Verify your Google email before converting HP to AI credits.')
  }

  const body = await c.req.json<Record<string, unknown>>().catch(() => null)
  const hpAmount = body?.hp_amount
  const idempotencyKey = typeof body?.idempotency_key === 'string'
    ? body.idempotency_key
    : c.req.header('Idempotency-Key') ?? ''
  if (typeof hpAmount !== 'number' || !Number.isSafeInteger(hpAmount) || hpAmount <= 0) {
    return error(c, 400, 'invalid_hp_amount', 'HP amount must be a positive whole number.')
  }
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) {
    return error(c, 400, 'invalid_idempotency_key', 'A unique retry key is required for this conversion.')
  }
  const requestedWalletId = typeof body?.wallet_id === 'string' ? body.wallet_id.trim() : ''
  if (body?.wallet_id !== undefined && (!requestedWalletId || !/^[A-Za-z0-9_-]{1,128}$/.test(requestedWalletId))) {
    return error(c, 400, 'invalid_wallet', 'Select a valid linked wallet.')
  }

  const creditsPerHp = hpAiCreditsPerHp(c.env)
  const aiCredits = aiCreditsForHp(hpAmount, creditsPerHp)
  if (aiCredits === null) {
    return error(c, 400, 'invalid_conversion', 'That HP amount is too large to convert safely.')
  }

  try {
    let walletId: string
    if (requestedWalletId) {
      const linked = await getLinkedHpWallet(c.env.DB, requestedWalletId, user.id)
      if (!linked) {
        return error(c, 403, 'wallet_not_linked', 'This wallet is not linked to your AI account.')
      }
      walletId = linked.id
    } else {
      const cookieWallet = await findHpWallet(c.env.DB, c.req.header('cookie') ?? null)
      if (cookieWallet) {
        const owner = await hpWalletOwner(c.env.DB, cookieWallet.id)
        if (owner && owner !== user.id) {
          return error(c, 403, 'wallet_not_linked', 'This wallet is linked to another AI account.')
        }
        if (!owner) {
          const priorRedemption = await c.env.DB.prepare(
            `SELECT ai_user_id FROM hasit_hp_redemptions
             WHERE wallet_id = ? AND ai_user_id != ?
             LIMIT 1`,
          ).bind(cookieWallet.id, user.id).first<{ ai_user_id: string }>()
          if (priorRedemption) {
            return error(c, 403, 'wallet_history_conflict', 'This wallet already belongs to another AI account. Link it to that account first.')
          }
        }
        walletId = cookieWallet.id
      } else {
        const linkedWallets = await listLinkedHpWallets(c.env.DB, user.id)
        if (linkedWallets.length === 1) {
          walletId = linkedWallets[0].id
        } else if (linkedWallets.length > 1) {
          return error(c, 400, 'wallet_selection_required', 'Select which linked wallet to convert from.')
        } else {
          return error(c, 410, 'legacy_wallet_unavailable', 'Cross-property wallet conversion is no longer offered.')
        }
      }
    }
    const existingRedemption = await c.env.DB.prepare(
      `SELECT id FROM hasit_hp_redemptions
        WHERE wallet_id = ? AND idempotency_key = ?
        LIMIT 1`,
    ).bind(walletId, idempotencyKey).first<{ id: string }>()
    if (!existingRedemption) {
      const dayStart = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)
      const [userDaily, globalDaily] = await Promise.all([
        c.env.DB.prepare(
          `SELECT COALESCE(SUM(hp_amount), 0) AS total
             FROM hasit_hp_redemptions
            WHERE ai_user_id = ? AND created_at >= ?`,
        ).bind(user.id, dayStart).first<{ total: number }>(),
        c.env.DB.prepare(
          `SELECT COALESCE(SUM(hp_amount), 0) AS total
             FROM hasit_hp_redemptions
            WHERE created_at >= ?`,
        ).bind(dayStart).first<{ total: number }>(),
      ])
      if (Number(userDaily?.total ?? 0) + hpAmount > HP_DAILY_USER_CONVERSION_CAP) {
        return error(
          c,
          429,
          'daily_conversion_cap_exceeded',
          `Daily conversion limit is ${HP_DAILY_USER_CONVERSION_CAP.toLocaleString('en-US')} HP per account. Try again after UTC midnight.`,
        )
      }
      if (Number(globalDaily?.total ?? 0) + hpAmount > HP_DAILY_GLOBAL_CONVERSION_CAP) {
        return error(
          c,
          429,
          'global_conversion_cap_exceeded',
          'Daily HP conversion pool is full. Try again after UTC midnight.',
        )
      }
    }
    const result = await redeemHpForAiCredits(c.env.DB, {
      walletId,
      aiUserId: user.id,
      idempotencyKey,
      hpAmount,
      aiCredits,
      creditsPerHp,
    })
    if (!result.ok) {
      if (result.reason === 'insufficient_hp') {
        return error(c, 409, 'insufficient_hp', `You have ${result.hpBalance.toLocaleString('en-US')} HP; this conversion needs ${hpAmount.toLocaleString('en-US')} HP.`)
      }
      if (result.reason === 'wallet_conflict') {
        return error(c, 403, 'wallet_history_conflict', 'This wallet already belongs to another AI account. Link it to that account first.')
      }
      if (result.reason === 'conflict') {
        return error(c, 409, 'idempotency_conflict', 'That retry key was already used for a different conversion. Start a new conversion.')
      }
      return error(c, 409, 'conversion_in_progress', 'That conversion is still being processed. Retry with the same retry key.')
    }
    return c.json({
      ok: true,
      redemption: {
        id: result.redemptionId,
        hp_amount: result.hpAmount,
        ai_credits: result.aiCredits,
      },
      hp_balance: result.hpBalance,
      ai_balance: result.aiBalance,
      already_redeemed: result.alreadyRedeemed,
    })
  } catch (caught) {
    console.error('[hp] conversion failed', caught)
    return error(c, 500, 'conversion_failed', 'Could not complete the HP conversion. Retry with the same key; a completed receipt will not be converted twice.')
  }
})

export default app
