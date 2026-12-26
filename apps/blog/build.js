#!/usr/bin/env node

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderThemeToggle, THEME_HEAD } from '../../src/lib/theme.ts';

const root = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(root, 'dist');
const wxrPath = path.join(root, 'data', 'wordpress-export.xml');

function decodeXml(text) {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity) => {
      if (entity[0] === '#') {
        const value = entity[1].toLowerCase() === 'x'
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
        return Number.isFinite(value) ? String.fromCodePoint(value) : _;
      }
      return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity.toLowerCase()];
    });
}

function field(item, tag) {
  const match = item.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return match ? decodeXml(match[1]).trim() : '';
}

function decodeSlug(slug) {
  try {
    return decodeURIComponent(slug);
  } catch {
    return slug;
  }
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function layout(title, body, description = "Hasit Bhatt's Blog — Just another open book", canonical = 'https://blog.hasit.in/') {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="${escapeHtml(description.slice(0, 155))}"><link rel="canonical" href="${escapeHtml(canonical)}">
${THEME_HEAD}
<title>${escapeHtml(title)} | Hasit Bhatt's Blog</title><link rel="stylesheet" href="https://hasit.in/theme.css"><style>
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text-primary);font:16px/1.75 var(--font-ui)}header,main,footer{max-width:800px;margin:auto;padding:var(--space-6)}header{padding-top:var(--space-8)}.site-heading{display:flex;align-items:center;justify-content:space-between;gap:var(--space-4)}h1,h2,h3{line-height:1.25}h1 a{color:inherit;text-decoration:none}a{color:var(--accent)}a:hover{color:var(--accent-hover)}article{padding:var(--space-6) 0;border-bottom:1px solid var(--border)}article h2{margin:0}time,.meta{color:var(--text-tertiary);font:14px/1.5 var(--font-ui)}img,video,iframe{max-width:100%;height:auto}pre{overflow:auto;padding:var(--space-4);background:var(--surface-hover);border-radius:var(--radius-ui)}blockquote{border-left:3px solid var(--accent);margin-left:0;padding-left:var(--space-5)}footer{font-size:14px;color:var(--text-tertiary)}
</style><script defer src="https://hasit.in/theme.js"></script></head><body><header><div class="site-heading"><h1><a href="/">Hasit Bhatt's Blog</a></h1>${renderThemeToggle()}</div><p>Just another open book</p></header><main>${body}</main><footer><a href="/">All writing</a></footer></body></html>`;
}

function publishedItems(wxr) {
  return [...wxr.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => ({
    title: field(item, 'title'),
    slug: decodeSlug(field(item, 'wp:post_name')),
    date: field(item, 'wp:post_date'),
    type: field(item, 'wp:post_type'),
    status: field(item, 'wp:status'),
    content: field(item, 'content:encoded'),
    excerpt: field(item, 'excerpt:encoded'),
  })).filter(item => ['post', 'page'].includes(item.type)
    && item.status === 'publish' && item.slug);
}

async function main() {
  const items = publishedItems(await readFile(wxrPath, 'utf8'));
  const posts = items.filter(item => item.type === 'post')
    .sort((a, b) => b.date.localeCompare(a.date));
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });

  const cards = posts.map(post => {
    const date = post.date && post.date !== '0000-00-00 00:00:00'
      ? new Date(`${post.date.replace(' ', 'T')}Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
      : '';
    const excerpt = post.excerpt || post.content.replace(/<[^>]+>/g, ' ').slice(0, 320);
    return `<article><h2><a href="/${escapeHtml(post.slug)}/">${escapeHtml(post.title)}</a></h2><p class="meta"><time>${date}</time></p><div>${excerpt}</div><a href="/${escapeHtml(post.slug)}/">Read more →</a></article>`;
  }).join('\n');
  const pageSize = 10;
  const pageCount = Math.ceil(posts.length / pageSize);
  for (let page = 1; page <= pageCount; page += 1) {
    const pageDir = page === 1 ? output : path.join(output, 'page', String(page));
    await mkdir(pageDir, { recursive: true });
    const pageCards = posts.slice((page - 1) * pageSize, page * pageSize).map(post => {
      const date = post.date && post.date !== '0000-00-00 00:00:00'
        ? new Date(`${post.date.replace(' ', 'T')}Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
        : '';
      const excerpt = post.excerpt || post.content.replace(/<[^>]+>/g, ' ').slice(0, 320);
      return `<article><h2><a href="/${escapeHtml(post.slug)}/">${escapeHtml(post.title)}</a></h2><p class="meta"><time>${date}</time></p><div>${excerpt}</div><a href="/${escapeHtml(post.slug)}/">Read more →</a></article>`;
    }).join('\n');
    const previous = page > 1
      ? `<a rel="prev" href="${page === 2 ? '/' : `/page/${page - 1}/`}">← Newer posts</a>`
      : '<span></span>';
    const next = page < pageCount
      ? `<a rel="next" href="/page/${page + 1}/">Older posts →</a>`
      : '<span></span>';
    const pager = `<nav aria-label="Post pages" style="display:flex;justify-content:space-between;padding:28px 0">${previous}<span>Page ${page} of ${pageCount}</span>${next}</nav>`;
    await writeFile(path.join(pageDir, 'index.html'), layout("Hasit's writing", `${pageCards}${pager}`));
  }

  for (const item of items) {
    const dir = path.join(output, item.slug);
    await mkdir(dir, { recursive: true });
    const date = item.date && item.date !== '0000-00-00 00:00:00'
      ? new Date(`${item.date.replace(' ', 'T')}Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
      : '';
    const body = `<article><h2>${escapeHtml(item.title)}</h2>${date ? `<p class="meta"><time>${date}</time></p>` : ''}<div>${item.content}</div></article>`;
    const canonical = `https://blog.hasit.in/${item.slug}/`;
    await writeFile(path.join(dir, 'index.html'), layout(item.title, body, item.excerpt || item.title, canonical));
  }

  const urls = [
    `<url><loc>https://blog.hasit.in/</loc></url>`,
    ...Array.from({ length: pageCount - 1 }, (_, index) => `<url><loc>https://blog.hasit.in/page/${index + 2}/</loc></url>`),
    ...items.map(item => `<url><loc>https://blog.hasit.in/${item.slug}/</loc><lastmod>${item.date.slice(0, 10)}</lastmod></url>`),
  ].join('\n');
  await writeFile(path.join(output, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>\n`);
  // LLM crawlers may read the homepage only; search engines keep full access.
  const llmCrawlers = [
    'AI2Bot', 'Amazonbot', 'anthropic-ai', 'Applebot-Extended', 'Bytespider',
    'CCBot', 'ChatGPT-User', 'Claude-SearchBot', 'Claude-User', 'Claude-Web',
    'ClaudeBot', 'cohere-ai', 'cohere-training-data-crawler', 'Diffbot',
    'DuckAssistBot', 'FacebookBot', 'Google-Extended', 'GPTBot',
    'ImagesiftBot', 'Meta-ExternalAgent', 'Meta-ExternalFetcher',
    'MistralAI-User', 'OAI-SearchBot', 'Omgilibot', 'Perplexity-User',
    'PerplexityBot', 'Timpibot', 'Webzio-Extended', 'YouBot',
  ];
  const llmBlock = [
    '# LLM crawlers: homepage only, nothing beyond.',
    ...llmCrawlers.map((name) => `User-agent: ${name}`),
    'Allow: /$',
    'Disallow: /',
    '',
  ].join('\n');
  await writeFile(path.join(output, 'robots.txt'), `${llmBlock}User-agent: *\nAllow: /\nSitemap: https://blog.hasit.in/sitemap.xml\n`);
  await writeFile(path.join(output, '_headers'), '/*\n  Strict-Transport-Security: max-age=31536000; includeSubDomains; preload\n  Content-Security-Policy: default-src \'self\'; script-src \'self\' \'unsafe-inline\' https://hasit.in; style-src \'self\' \'unsafe-inline\' https://hasit.in https://fonts.googleapis.com; font-src \'self\' data: https://hasit.in https://fonts.gstatic.com; img-src \'self\' data: https:; connect-src \'self\'; frame-ancestors \'none\'; base-uri \'self\'; form-action \'self\'; object-src \'none\'; upgrade-insecure-requests\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: DENY\n');
  console.log(`Built ${posts.length} posts and ${items.length - posts.length} pages into apps/blog/dist`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
