import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildMemoryStatements } from '../scripts/migrate-ai-memory-match.js';

const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');

test('the Memory Match migration only adds columns that are missing, so it is re-runnable', () => {
  assert.deepEqual(buildMemoryStatements([]), [
    'ALTER TABLE freellm_game_rounds ADD COLUMN memory_first_index INTEGER',
    'ALTER TABLE freellm_game_rounds ADD COLUMN memory_matched_mask INTEGER NOT NULL DEFAULT 0',
  ]);
  assert.deepEqual(buildMemoryStatements(['id', 'memory_first_index']), [
    'ALTER TABLE freellm_game_rounds ADD COLUMN memory_matched_mask INTEGER NOT NULL DEFAULT 0',
  ]);
  assert.deepEqual(
    buildMemoryStatements(['memory_first_index', 'memory_matched_mask']),
    [],
  );
});

test('remote migration job must finish before deploy and deploy verifies Responses schema', () => {
  assert.match(workflow, /deploy:\s*\n\s*needs:\s*migrate/);
  assert.match(workflow, /needs\.migrate\.result\s*==\s*'success'.*needs\.migrate\.result\s*==\s*'skipped'/s);
  assert.match(workflow, /npx wrangler d1 execute hasit-in --remote --command[\s\S]*\(SELECT 1 FROM freellm_responses_cache LIMIT 0\)/);
  assert.match(workflow, /migrate:\s*\n\s*if:\s*github\.event_name == 'workflow_dispatch' && inputs\.run_migrations/);
  assert.match(workflow, /npx wrangler d1 execute hasit-in --remote --file=migrations\/014_freellm_responses_cache\.sql[\s\S]*?run_migrations/);
  assert.match(workflow, /\(SELECT 1 FROM freellm_provider_attempts LIMIT 0\)/);
  assert.match(workflow, /\(SELECT token_id FROM freellm_usage_attribution LIMIT 0\)/);
  assert.match(workflow, /\(SELECT surface FROM freellm_usage_attribution LIMIT 0\)/);
  assert.match(workflow, /npx wrangler d1 execute hasit-in --remote --file=migrations\/017_ai_provider_attempts\.sql[\s\S]*?run_migrations/);
  assert.match(workflow, /npx wrangler d1 execute hasit-in --remote --file=migrations\/018_ai_usage_attribution\.sql[\s\S]*?run_migrations/);
  assert.match(workflow, /node scripts\/migrate-ai-memory-match\.js --remote[\s\S]*?run_migrations/);
  assert.match(workflow, /npx wrangler d1 execute hasit-in --remote --file=migrations\/019_expiring_bonus_buckets\.sql[\s\S]*?run_migrations/);
  assert.match(workflow, /\(SELECT 1 FROM freellm_bonus_buckets LIMIT 0\)/);
  assert.match(workflow, /\(SELECT memory_first_index FROM freellm_game_rounds LIMIT 0\)/);
  assert.match(workflow, /\(SELECT memory_matched_mask FROM freellm_game_rounds LIMIT 0\)/);
  assert.match(workflow, /node scripts\/migrate-fitness-runtime\.js --remote[\s\S]*?run_migrations/);
  assert.doesNotMatch(workflow, /npm run db:migrate:remote/);
  assert.doesNotMatch(workflow, /npm run db:migrate:remote[\s\S]*?if:\s*github\.event_name == 'push'/);
});
