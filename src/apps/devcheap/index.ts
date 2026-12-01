import { Hono } from 'hono';
import type { Env } from '../../env.ts';
import { proxyPages } from '../../lib/pages-proxy.ts';

type AppEnv = { Bindings: Env };
const JSON_HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const ALLOWED_ORIGINS = ['https://devcheap.click', 'https://devcheap-3uq.pages.dev', 'http://localhost:8788', 'http://localhost:3000', 'http://localhost:5173', 'http://127.0.0.1:8788', 'http://127.0.0.1:3000', 'http://127.0.0.1:5173'];
const LINK_TYPES = new Set(['claim_deal', 'top_picks_claim', 'coupon_copy', 'llm_provider', 'nav_click']);

function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS }); }
function allowedOrigin(request: Request) { const origin = request.headers.get('Origin') || request.headers.get('Referer') || ''; return !origin || ALLOWED_ORIGINS.some((item) => origin.startsWith(item)); }

async function trackClick(request: Request, env: Env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...JSON_HEADERS, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' } });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!allowedOrigin(request)) return json({ error: 'Forbidden' }, 403);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const dealId = typeof body?.deal_id === 'string' ? body.deal_id.trim().slice(0, 64) : '';
  const linkType = typeof body?.link_type === 'string' ? body.link_type.trim() : '';
  if (!dealId) return json({ error: 'Missing deal_id' }, 400);
  if (!LINK_TYPES.has(linkType)) return json({ error: 'Invalid link_type' }, 400);
  if (env.SUBSCRIBERS) {
    const day = new Date().toISOString().slice(0, 10);
    const prefix = `click_count:${day}:${dealId}:${linkType}`;
    const totalKey = `click_total:${day}`;
    await env.SUBSCRIBERS.put(`click:${day}:${dealId}:${linkType}:${Date.now()}`, JSON.stringify(body), { expirationTtl: 60 * 60 * 24 * 90 });
    const count = Number(await env.SUBSCRIBERS.get(prefix) || 0) + 1;
    const total = Number(await env.SUBSCRIBERS.get(totalKey) || 0) + 1;
    await env.SUBSCRIBERS.put(prefix, String(count), { expirationTtl: 60 * 60 * 24 * 90 });
    await env.SUBSCRIBERS.put(totalKey, String(total), { expirationTtl: 60 * 60 * 24 * 90 });
  }
  return json({ ok: true });
}

function authMarkdown() {
  return `# auth.md — DevCheap Agent Registration\n\nDevCheap is a public directory of developer tool deals. Agents can browse, search, filter, and discover deals without authentication.\n\n## Registration\n\nPOST /agent/register with {"scope":"deals:read"}.\n\n## Discovery\n\n- /.well-known/oauth-protected-resource\n- /.well-known/oauth-authorization-server\n- /.well-known/agent-skills/index.json\n`;
}

async function unsubscribe(request: Request, env: Env) {
  const email = (new URL(request.url).searchParams.get('email') || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return new Response('<h1>Unsubscribe</h1><p>That link looks off.</p>', { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  const record = env.SUBSCRIBERS ? JSON.parse(await env.SUBSCRIBERS.get(`sub:${email}`) || 'null') : null;
  if (env.RESEND_API_KEY && record?.resendContactId) await fetch(`https://api.resend.com/contacts/${record.resendContactId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` } }).catch(() => undefined);
  if (env.SUBSCRIBERS) await env.SUBSCRIBERS.delete(`sub:${email}`);
  return new Response(`<h1>You’re unsubscribed.</h1><p>${email} is off the list.</p>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

async function agentRegister(request: Request, env: Env) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const body = await request.json().catch(() => null) as { scope?: string } | null;
  if (body?.scope !== 'deals:read') return json({ error: 'scope must be deals:read' }, 400);
  const token = `dc_${crypto.randomUUID().replaceAll('-', '')}`;
  if (env.SUBSCRIBERS) await env.SUBSCRIBERS.put(`agent:${token}`, JSON.stringify({ scope: 'deals:read', createdAt: new Date().toISOString() }), { expirationTtl: 60 * 60 * 24 * 30 });
  return json({ access_token: token, token_type: 'bearer', scope: 'deals:read' }, 201);
}

async function agentClaim(request: Request, env: Env) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token || !env.SUBSCRIBERS || !(await env.SUBSCRIBERS.get(`agent:${token}`))) return json({ error: 'invalid token' }, 401);
  return json({ ok: true, scope: 'deals:read' });
}

async function subscribe(request: Request, env: Env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...JSON_HEADERS, 'Access-Control-Allow-Methods': 'POST, OPTIONS' } });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!allowedOrigin(request)) return json({ error: 'Forbidden' }, 403);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'Invalid email' }, 400);
  if (!env.TURNSTILE_SECRET_KEY) return json({ error: 'Forbidden' }, 403);
  const token = typeof body?.['cf-turnstile-response'] === 'string' ? body['cf-turnstile-response'] : '';
  const verified = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token }) }).then((r) => r.json() as Promise<{ success?: boolean }>).catch(() => ({ success: false }));
  if (!verified.success) return json({ error: 'Forbidden' }, 403);
  if (env.SUBSCRIBERS) {
    const existing = await env.SUBSCRIBERS.get(`sub:${email}`);
    if (existing) return json({ ok: true, duplicate: true });
    await env.SUBSCRIBERS.put(`sub:${email}`, JSON.stringify({ email, source: body?.source || 'devcheap.click', welcomed: false, ts: new Date().toISOString() }));
  }
  return json({ ok: true, duplicate: false, welcomed: false }, 201);
}

export const devcheapApp = new Hono<AppEnv>();
devcheapApp.all('/api/track-click', (c) => trackClick(c.req.raw, c.env));
devcheapApp.all('/api/subscribe', (c) => subscribe(c.req.raw, c.env));
devcheapApp.all('/api/unsubscribe', (c) => unsubscribe(c.req.raw, c.env));
devcheapApp.get('/auth.md', () => new Response(authMarkdown(), { headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Access-Control-Allow-Origin': '*' } }));
devcheapApp.post('/agent/register', (c) => agentRegister(c.req.raw, c.env));
devcheapApp.post('/agent/claim', (c) => agentClaim(c.req.raw, c.env));
devcheapApp.post('/agent/auth', (c) => agentRegister(c.req.raw, c.env));
devcheapApp.post('/agent/token', (c) => agentClaim(c.req.raw, c.env));
devcheapApp.get('/.well-known/oauth-protected-resource', (c) => c.json({ resource: 'https://devcheap.click', authorization_servers: ['https://devcheap.click'], scopes_supported: ['deals:read'], bearer_methods_supported: ['header'] }));
devcheapApp.get('/.well-known/oauth-authorization-server', (c) => c.json({ issuer: 'https://devcheap.click', authorization_endpoint: 'https://devcheap.click/agent/auth', token_endpoint: 'https://devcheap.click/agent/token', registration_endpoint: 'https://devcheap.click/agent/register', scopes_supported: ['deals:read'] }));
devcheapApp.get('*', async (c) => {
  const pathname = new URL(c.req.url).pathname;
  const path = pathname.replace(/\/+$/, '') || '/';
  const assetPath = path === '/' || path.endsWith('/') ? `/_spa/devcheap${path === '/' ? '/index.html' : `${path}index.html`}` : `/_spa/devcheap${path}`;
  const url = new URL(c.req.url); url.pathname = assetPath;
  const asset = await c.env.ASSETS.fetch(new Request(url, c.req.raw));
  if (asset.status === 404) return c.notFound();
  const headers = new Headers(asset.headers); headers.set('X-Hasit-App', 'devcheap');
  return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
});
devcheapApp.all('*', (c) => c.notFound());
