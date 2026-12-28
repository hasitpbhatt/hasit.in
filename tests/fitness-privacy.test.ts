import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const privacyRoute = readFileSync(new URL('../apps/fitness/functions/routes/privacy.ts', import.meta.url), 'utf8')

test('Fitness export includes per-user reward balance and ledger data', () => {
  assert.match(privacyRoute, /SELECT \* FROM fitness_reward_balances WHERE user_id = \?/)
  assert.match(privacyRoute, /SELECT \* FROM fitness_reward_ledger WHERE user_id = \? ORDER BY created_at/)
  assert.match(privacyRoute, /rewardBalances:\s*rewardBalances\.results/)
  assert.match(privacyRoute, /rewardLedger:\s*rewardLedger\.results/)
})

test('Fitness profile export includes the saved staple settings', () => {
  const profileExport = privacyRoute.match(/SELECT user_id,[\s\S]*?FROM fitness_profiles WHERE user_id = \?/)
  assert.ok(profileExport, 'Fitness profile export query should remain user-scoped')
  for (const column of ['staple_roti_count', 'staple_rice_cups', 'staple_other_g', 'staple_other_label']) {
    assert.match(profileExport[0], new RegExp(`\\b${column}\\b`), column)
  }
})

test('Fitness data deletion removes per-user reward ledger and balance, not the shared account', () => {
  const deleteRoute = privacyRoute.slice(privacyRoute.indexOf("app.post('/api/fitness/data/delete'"))
  assert.match(deleteRoute, /DELETE FROM freellm_api_tokens WHERE user_id = \? AND label = 'fitness'/)
  assert.match(deleteRoute, /'fitness_reward_ledger'/)
  assert.match(deleteRoute, /'fitness_reward_balances'/)
  assert.doesNotMatch(deleteRoute, /DELETE FROM freellm_users\b/)
})

test('Fitness key provisioning checks an atomic privacy-deletion revocation fence', () => {
  const keyProvisioning = readFileSync(new URL('../apps/fitness/functions/lib/freellmKey.ts', import.meta.url), 'utf8')
  const app = readFileSync(new URL('../apps/fitness/functions/app.ts', import.meta.url), 'utf8')
  const sessions = readFileSync(new URL('../apps/fitness/functions/lib/session.ts', import.meta.url), 'utf8')
  assert.match(privacyRoute, /INSERT INTO fitness_session_revocations \(user_id, generation, revoked_at\)/)
  assert.match(keyProvisioning, /NOT EXISTS \([\s\S]*?FROM fitness_session_revocations[\s\S]*?user_id = \? AND generation IS NOT \?/)
  assert.match(keyProvisioning, /SELECT 1 AS revoked FROM fitness_session_revocations WHERE user_id = \? AND generation IS NOT \?/)
  assert.match(keyProvisioning, /if \(revoked\) return null/)
  assert.match(keyProvisioning, /if \(!registered\) \{[\s\S]*?return null/)
  assert.match(app, /beginSessionRequest\(c\.env\.DB, session\.userId, session\.revocationGeneration\)/)
  assert.match(sessions, /export async function beginSessionRequest/)
  assert.match(sessions, /export async function beginSessionDeletion/)
})

test('Fitness dashboard greeting does not expose derived username in any locale', () => {
  const dashboard = readFileSync(new URL('../apps/fitness/src/pages/Dashboard.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(dashboard, /dash\.niceWork['"]\s*,\s*\{\s*name/)
  assert.doesNotMatch(dashboard, /user\.username/)
  assert.match(dashboard, /t\('dash\.niceWork'\)/)

  for (const locale of ['en', 'gu', 'hi']) {
    const catalogue = readFileSync(new URL(`../apps/fitness/src/i18n/${locale}.ts`, import.meta.url), 'utf8')
    const match = catalogue.match(/'dash\.niceWork':\s*'([^']*)'/)
    assert.ok(match, `${locale}.ts must define dash.niceWork`)
    assert.doesNotMatch(match[1], /\{name\}/, `${locale}.ts dash.niceWork must not interpolate {name}`)
  }
})
