import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');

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
  assert.match(workflow, /node scripts\/migrate-fitness-runtime\.js --remote[\s\S]*?run_migrations/);
  assert.doesNotMatch(workflow, /npm run db:migrate:remote/);
  assert.doesNotMatch(workflow, /npm run db:migrate:remote[\s\S]*?if:\s*github\.event_name == 'push'/);
});
