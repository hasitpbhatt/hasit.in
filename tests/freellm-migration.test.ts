import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../migrations/013_freellm_remove_user_credentials.sql', import.meta.url),
  'utf8',
);

test('personal credential cleanup removes child rows before connections', () => {
  const health = migration.indexOf('DELETE FROM freellm_key_health_events');
  const tokens = migration.indexOf('UPDATE freellm_api_tokens');
  const connections = migration.indexOf('DELETE FROM freellm_connections');

  assert.ok(health >= 0, 'key health rows must be removed');
  assert.ok(tokens >= 0, 'API token connection bindings must be cleared');
  assert.ok(connections >= 0, 'personal connections must be removed');
  assert.ok(health < connections, 'child rows must be deleted before parent connections');
  assert.ok(tokens < connections, 'token bindings must be cleared before connections');
  assert.match(migration, /WHERE scope = 'personal'/, 'admin-managed pool rows must survive');
});

test('personal credential cleanup keeps pool tables intact', () => {
  assert.doesNotMatch(migration, /DROP TABLE/i);
  assert.doesNotMatch(migration, /freellm_upstream_keys/i);
  assert.doesNotMatch(migration, /freellm_usage_events/i);
});
