import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const wrangler = readFileSync(path.join(root, 'wrangler.toml'), 'utf8');

test('every routed app hostname has a Worker custom domain', () => {
  const hosts = [
    'hasit.in',
    'www.hasit.in',
    'trx.hasit.in',
    'trx2.hasit.in',
    'ai.hasit.in',
    'freellm.hasit.in',
    'validate-llm.hasit.in',
    'fitness.hasit.in',
    'quizify.hasit.in',
    'quiz.hasit.in',
    'interview.hasit.in',
    'auth.hasit.in',
  ];
  for (const host of hosts) {
    assert.ok(
      wrangler.includes(`pattern = "${host}"`),
      `wrangler.toml routes is missing ${host}`,
    );
  }
});

test('blog.hasit.in must never become a Worker route', () => {
  // blog.hasit.in is the separate Cloudflare Pages project (apps/blog). A
  // Worker route for it makes `wrangler deploy` steal the custom domain from
  // Pages and takes the blog down.
  assert.ok(
    !wrangler.includes('"blog.hasit.in"'),
    'blog.hasit.in belongs to the Pages project, not the Worker routes',
  );
});
