import type { D1Database } from '@cloudflare/workers-types';

/** Build a settings lookup from trx_settings rows. */
export function toSettingsMap(rows: Record<string, unknown>[]): Map<string, string> {
  return new Map(
    rows.map((row): [string, string] => [String(row.name ?? ''), String(row.value ?? '')])
  );
}

// TRX Faucet queries (existing tables with trx_ prefix)
/**
 * Production's legacy trx_locks table has CHECK (kind IN ('ip', 'address')),
 * so session locks must use one of those kinds with a namespaced key rather
 * than a new kind value.
 */
export type TrxLockKind = 'ip' | 'address';

export const TRX_SESSION_LOCK_PREFIX = 'session:';

/**
 * Key namespace for one-shot claim-session locks. The lock row is acquired
 * and never released, so it blocks replay for the claim JWT lifetime.
 */
export function trxSessionLockKey(csrf: string): string {
  return `${TRX_SESSION_LOCK_PREFIX}${csrf}`;
}

export const trx = {
  settings: {
    get: (db: D1Database, name: string) =>
      db.prepare('SELECT value FROM trx_settings WHERE name = ?').bind(name).first(),
    set: (db: D1Database, name: string, value: string) =>
      db.prepare('INSERT OR REPLACE INTO trx_settings (name, value) VALUES (?, ?)').bind(name, value).run(),
    getAll: (db: D1Database) =>
      db.prepare('SELECT name, value FROM trx_settings').all(),
  },

  claimlog: {
    insert: (db: D1Database, data: { address: string; ip: string; reward: number }) =>
      db.prepare('INSERT INTO trx_claimlog (address, ip, time, reward) VALUES (?, ?, unixepoch(), ?)')
        .bind(data.address, data.ip, data.reward).run(),
    recent: (db: D1Database, limit = 10) =>
      db.prepare('SELECT address, time, reward FROM trx_claimlog WHERE address != \'\' ORDER BY id DESC LIMIT ?')
        .bind(limit).all(),
    byAddress: (db: D1Database, address: string, limit = 50) =>
      db.prepare('SELECT * FROM trx_claimlog WHERE address = ? ORDER BY time DESC LIMIT ?')
        .bind(address, limit).all(),
    byIp: (db: D1Database, ip: string, limit = 50) =>
      db.prepare('SELECT * FROM trx_claimlog WHERE ip = ? ORDER BY time DESC LIMIT ?')
        .bind(ip, limit).all(),
    countLast24h: (db: D1Database, address: string, ip: string) =>
      db.prepare('SELECT COUNT(*) as count FROM trx_claimlog WHERE (address = ? OR ip = ?) AND time > ?')
        .bind(address, ip, Date.now() / 1000 - 86400).first(),
    /**
     * Public activity counters for the page's social-proof strip.
     *
     * Scoped to a 24h window so it never scans the whole ledger: both counts
     * only touch rows inside the range. `trx_claimlog.time` is indexed.
     */
    activity24h: (db: D1Database, sinceSeconds: number) =>
      db.prepare(`
        SELECT
          COUNT(*) as claims24h,
          COUNT(DISTINCT address) as users24h
        FROM trx_claimlog
        WHERE address != '' AND time > ?
      `).bind(sinceSeconds).first(),
    /** Lifetime totals — only used when the 24h window has no claims. */
    totals: (db: D1Database) =>
      db.prepare(`
        SELECT COUNT(*) as totalClaims, COUNT(DISTINCT address) as totalUsers
        FROM trx_claimlog WHERE address != ''
      `).first(),
    getBalance: (db: D1Database) =>
      db.prepare('SELECT value FROM trx_settings WHERE name = \'balance\'').first(),
    setBalance: (db: D1Database, balance: string) =>
      db.prepare('INSERT OR REPLACE INTO trx_settings (name, value) VALUES (\'balance\', ?)').bind(balance).run(),
  },

  ips: {
    getLastUsed: (db: D1Database, ip: string) =>
      db.prepare('SELECT last_used FROM trx_ips WHERE ip = ?').bind(ip).first(),
    setLastUsed: (db: D1Database, ip: string) =>
      db.prepare('INSERT OR REPLACE INTO trx_ips (ip, last_used) VALUES (?, unixepoch())').bind(ip).run(),
  },

  addresses: {
    getLastUsed: (db: D1Database, address: string) =>
      db.prepare('SELECT last_used, ref_id FROM trx_addresses WHERE address = ?').bind(address).first(),
    setLastUsed: (db: D1Database, address: string, refId?: number) => {
      // Do not use INSERT OR REPLACE here: SQLite replaces the whole row and
      // would erase an existing referral attribution on a later direct claim.
      if (refId) {
        return db.prepare(`
          INSERT INTO trx_addresses (address, last_used, ref_id) VALUES (?, unixepoch(), ?)
          ON CONFLICT(address) DO UPDATE SET
            last_used = excluded.last_used,
            ref_id = excluded.ref_id
        `).bind(address, refId).run();
      }
      return db.prepare(`
        INSERT INTO trx_addresses (address, last_used) VALUES (?, unixepoch())
        ON CONFLICT(address) DO UPDATE SET last_used = excluded.last_used
      `).bind(address).run();
    },
  },

  streaks: {
    get: (db: D1Database, address: string) =>
      db.prepare('SELECT streak, last_claim_day FROM trx_streaks WHERE address = ?').bind(address)
        .first() as Promise<{ streak: number; last_claim_day: number } | null>,
    upsert: (db: D1Database, address: string, streak: number, day: number) =>
      db.prepare(`
        INSERT INTO trx_streaks (address, streak, last_claim_day)
        VALUES (?, ?, ?)
        ON CONFLICT(address) DO UPDATE SET streak = excluded.streak, last_claim_day = excluded.last_claim_day
      `).bind(address, streak, day).run(),
  },

  refs: {
    getByAddress: (db: D1Database, address: string) =>
      db.prepare('SELECT id, address FROM trx_refs WHERE address = ?').bind(address).first(),
    getById: (db: D1Database, id: number) =>
      db.prepare('SELECT id, address FROM trx_refs WHERE id = ?').bind(id).first(),
    create: (db: D1Database, address: string) =>
      db.prepare('INSERT OR IGNORE INTO trx_refs (address) VALUES (?)').bind(address).run(),
    getReferredUsers: (db: D1Database, refAddress: string) =>
      db.prepare(`
        SELECT a.address, a.last_used 
        FROM trx_refs r 
        LEFT JOIN trx_addresses a ON r.id = a.ref_id 
        WHERE r.address = ? AND a.address IS NOT NULL
        ORDER BY a.last_used DESC
      `).bind(refAddress).all(),
    countReferred: (db: D1Database) =>
      db.prepare('SELECT COUNT(*) as count FROM trx_addresses WHERE ref_id IS NOT NULL').first(),
  },

  referralTokens: {
    create: (db: D1Database, data: { tokenHash: string; refId: number }) =>
      db.prepare('INSERT INTO trx_referral_tokens (token_hash, ref_id, created_at) VALUES (?, ?, unixepoch())')
        .bind(data.tokenHash, data.refId).run(),
    getByHash: (db: D1Database, tokenHash: string) =>
      db.prepare('SELECT ref_id FROM trx_referral_tokens WHERE token_hash = ?').bind(tokenHash).first(),
  },

  locks: {
    /**
     * Take the lock only if no unexpired lock exists. One statement, so the
     * check and the insert cannot interleave with another request. Resolves
     * true when this caller now holds the lock.
     */
    acquire: async (db: D1Database, kind: TrxLockKind, key: string, ttlMinutes = 5): Promise<boolean> => {
      const result = await db.prepare(`
        INSERT OR REPLACE INTO trx_locks (kind, key, expires_at)
        SELECT ?, ?, unixepoch() + ? * 60
        WHERE NOT EXISTS (
          SELECT 1 FROM trx_locks WHERE kind = ? AND key = ? AND expires_at > unixepoch()
        )
      `).bind(kind, key, ttlMinutes, kind, key).run()
      return (result.meta?.changes ?? 0) > 0
    },
    /**
     * Spend a claim session once. Stored as an `ip`-kind row because the
     * production table's CHECK constraint predates session locks; the
     * `session:` key prefix keeps it separate from real IP locks.
     */
    acquireSession: (db: D1Database, sessionId: string, ttlMinutes = 30): Promise<boolean> =>
      trx.locks.acquire(db, 'ip', trxSessionLockKey(sessionId), ttlMinutes),
    release: (db: D1Database, kind: TrxLockKind, key: string) =>
      db.prepare('DELETE FROM trx_locks WHERE kind = ? AND key = ?').bind(kind, key).run(),
    isLocked: (db: D1Database, kind: TrxLockKind, key: string) =>
      db.prepare('SELECT 1 FROM trx_locks WHERE kind = ? AND key = ? AND expires_at > unixepoch()')
        .bind(kind, key).first(),
  },

  pages: {
    getAll: (db: D1Database) =>
      db.prepare('SELECT url_name, name, html FROM trx_pages ORDER BY id').all(),
    getByUrlName: (db: D1Database, urlName: string) =>
      db.prepare('SELECT url_name, name, html FROM trx_pages WHERE url_name = ?').bind(urlName).first(),
  },

  analytics: {
    track: (db: D1Database, data: { userId: number; app: string; event: string; properties?: object; sessionId?: string }) =>
      db.prepare(`
        INSERT INTO analytics_events (user_id, app, event, properties, session_id)
        VALUES (?, ?, ?, ?, ?)
      `).bind(data.userId, data.app, data.event, JSON.stringify(data.properties ?? {}), data.sessionId ?? null).run(),
    getEvents: (db: D1Database, app: string, event?: string, limit = 100) => {
      if (event) {
        return db.prepare('SELECT * FROM analytics_events WHERE app = ? AND event = ? ORDER BY created_at DESC LIMIT ?')
          .bind(app, event, limit).all();
      }
      return db.prepare('SELECT * FROM analytics_events WHERE app = ? ORDER BY created_at DESC LIMIT ?')
        .bind(app, limit).all();
    },
    funnel: (db: D1Database, app: string, events: string[]) =>
      db.prepare(`
        SELECT event, COUNT(DISTINCT user_id) as users, COUNT(*) as total
        FROM analytics_events WHERE app = ? AND event IN (${events.map(() => '?').join(',')})
        GROUP BY event
      `).bind(app, ...events).all(),
  },
};