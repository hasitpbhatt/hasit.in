import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Crawl policy: search engines may index public pages (SEO), but LLM crawlers
 * may read the homepage only (`Allow: /$` + `Disallow: /`). Private prefixes
 * stay disallowed for everyone. The blog generator emits the same block.
 */

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

type Group = { agents: string[]; allow: string[]; disallow: string[] };

function parseRobots(text: string): Group[] {
  const groups: Group[] = [];
  let current: Group | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const [directive, ...rest] = line.split(':');
    const value = rest.join(':').trim();
    const key = directive.trim().toLowerCase();
    if (key === 'user-agent') {
      if (!current || current.allow.length || current.disallow.length) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.agents.push(value);
    } else if (key === 'allow' && current) {
      current.allow.push(value);
    } else if (key === 'disallow' && current) {
      current.disallow.push(value);
    }
  }
  return groups;
}

const LLM_BOTS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'anthropic-ai',
  'CCBot',
  'Google-Extended',
  'Meta-ExternalAgent',
  'Meta-ExternalFetcher',
  'PerplexityBot',
  'Perplexity-User',
  'Bytespider',
  'Applebot-Extended',
  'Amazonbot',
  'cohere-ai',
  'MistralAI-User',
];

for (const file of ['public/robots.txt', 'apps/ai/public/robots.txt']) {
  test(`${file}: every LLM crawler is limited to the homepage`, () => {
    const groups = parseRobots(read(file));
    const wildcard = groups.find((group) => group.agents.includes('*'));
    assert.ok(wildcard, 'missing User-agent: * group');
    assert.ok(wildcard.allow.includes('/'), 'search engines must be allowed to crawl');
    assert.ok(!wildcard.disallow.includes('/'), 'wildcard crawlers must not be fully blocked');

    for (const prefix of ['/_spa/', '/apps/', '/api/', '/v1/']) {
      assert.ok(wildcard.disallow.includes(prefix), `${file}: private prefix ${prefix} must stay disallowed`);
    }

    for (const bot of LLM_BOTS) {
      const group = groups.find((candidate) => candidate.agents.includes(bot));
      assert.ok(group, `${file}: missing LLM crawler ${bot}`);
      assert.deepEqual(group.allow, ['/$'], `${file}: ${bot} may only be allowed the homepage`);
      assert.deepEqual(group.disallow, ['/'], `${file}: ${bot} must be disallowed beyond the homepage`);
    }
  });

  test(`${file}: LLM blocks do not leak into the wildcard group`, () => {
    const groups = parseRobots(read(file));
    const wildcard = groups.find((group) => group.agents.includes('*'));
    assert.ok(wildcard);
    assert.ok(!wildcard.agents.some((agent) => LLM_BOTS.includes(agent)));
  });
}

test('blog robots generator applies the same LLM homepage-only block', () => {
  const source = read('apps/blog/build.js');
  for (const bot of LLM_BOTS) {
    assert.ok(source.includes(`'${bot}'`), `blog build.js missing ${bot}`);
  }
  assert.match(source, /'Allow: \/\$'/);
  assert.match(source, /'Disallow: \/'/);
});

test('apps/ai sitemap URLs are crawlable by search engines', () => {
  const groups = parseRobots(read('apps/ai/public/robots.txt'));
  const wildcard = groups.find((group) => group.agents.includes('*'));
  assert.ok(wildcard, 'missing User-agent: * group');
  const sitemap = read('apps/ai/public/sitemap.xml');
  const urls = [...sitemap.matchAll(/<loc>https:\/\/ai\.hasit\.in([^<]*)<\/loc>/g)].map((match) => match[1] || '/');
  assert.ok(urls.includes('/models'));
  assert.ok(urls.includes('/providers'));
  for (const url of urls) {
    const blocked = wildcard.disallow.some((prefix) =>
      prefix.endsWith('/') ? url.startsWith(prefix) : url === prefix || url.startsWith(`${prefix}/`),
    );
    assert.equal(blocked, false, `${url} is in the sitemap but disallowed by robots.txt`);
  }
});
