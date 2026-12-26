export type HpLinkedWallet = {
  id: string
  balanceHp: number
  linkedAt: number
}

export type HpLinkResult =
  | { status: 'linked' | 'already_linked'; walletId: string; aiUserId: string }
  | { status: 'conflict' }

/** Return the AI owner of a wallet, if it has been explicitly linked. */
export async function hpWalletOwner(
  db: D1Database,
  walletId: string,
): Promise<string | null> {
  const row = await db.prepare(
    'SELECT ai_user_id FROM hasit_hp_wallet_links WHERE wallet_id = ?',
  ).bind(walletId).first<{ ai_user_id: string }>()
  return row?.ai_user_id ?? null
}

/**
 * Link the wallet presented by the browser to the authenticated user.
 * Existing links are never moved, and a wallet with another user's conversion
 * history cannot be adopted by a different account.
 */
export async function linkHpWallet(
  db: D1Database,
  walletId: string,
  aiUserId: string,
  now = Date.now(),
): Promise<HpLinkResult> {
  const existing = await hpWalletOwner(db, walletId)
  if (existing) {
    return existing === aiUserId
      ? { status: 'already_linked', walletId, aiUserId }
      : { status: 'conflict' }
  }

  const priorRedemption = await db.prepare(
    `SELECT ai_user_id FROM hasit_hp_redemptions
     WHERE wallet_id = ? AND ai_user_id != ?
     LIMIT 1`,
  ).bind(walletId, aiUserId).first<{ ai_user_id: string }>()
  if (priorRedemption) return { status: 'conflict' }

  await db.prepare(
    `INSERT OR IGNORE INTO hasit_hp_wallet_links (wallet_id, ai_user_id, linked_at)
     SELECT ?, ?, ?
     WHERE NOT EXISTS (
       SELECT 1 FROM hasit_hp_redemptions
        WHERE wallet_id = ? AND ai_user_id != ?
     )`,
  ).bind(walletId, aiUserId, now, walletId, aiUserId).run()

  const owner = await hpWalletOwner(db, walletId)
  if (owner !== aiUserId) return { status: 'conflict' }
  return { status: 'linked', walletId, aiUserId }
}

/** Resolve a linked wallet without accepting a bearer token from the caller. */
export async function getLinkedHpWallet(
  db: D1Database,
  walletId: string,
  aiUserId: string,
): Promise<HpLinkedWallet | null> {
  const row = await db.prepare(
    `SELECT w.id, w.balance_hp, l.linked_at
     FROM hasit_hp_wallet_links l
     JOIN hasit_hp_wallets w ON w.id = l.wallet_id
     WHERE w.id = ? AND l.ai_user_id = ?`,
  ).bind(walletId, aiUserId).first<{ id: string; balance_hp: number; linked_at: number }>()
  return row ? {
    id: row.id,
    balanceHp: Number(row.balance_hp),
    linkedAt: Number(row.linked_at),
  } : null
}

/** List only wallets owned by the authenticated AI user; never return tokens. */
export async function listLinkedHpWallets(
  db: D1Database,
  aiUserId: string,
): Promise<HpLinkedWallet[]> {
  const result = await db.prepare(
    `SELECT w.id, w.balance_hp, l.linked_at
     FROM hasit_hp_wallet_links l
     JOIN hasit_hp_wallets w ON w.id = l.wallet_id
     WHERE l.ai_user_id = ?
     ORDER BY l.linked_at, w.id`,
  ).bind(aiUserId).all<{ id: string; balance_hp: number; linked_at: number }>()
  return result.results.map((row) => ({
    id: row.id,
    balanceHp: Number(row.balance_hp),
    linkedAt: Number(row.linked_at),
  }))
}
