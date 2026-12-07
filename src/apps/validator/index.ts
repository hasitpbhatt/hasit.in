import { Hono } from 'hono';

import type { Env } from '../../env';
import { parseAllowedHosts } from '../../lib/outbound.ts';
import { forwardValidatorRequest } from '../../lib/validator-proxy.ts';
import { limitRequest } from '../../lib/rate-limit.ts';
import { getClientIP } from '../../lib/validator.ts';

/**
 * LLM API Validator — the BYOK proxy behind `validate-llm.hasit.in`.
 *
 * GET/POST/HEAD `/api/<path>?target=<api-base-url>` forwards one request to a
 * caller-supplied endpoint and returns the raw result. It is deliberately an
 * open proxy for public hosts: "validate your own endpoint" is the product.
 * What it is not allowed to do is reach private space, follow a redirect into
 * it, carry credentials across hosts, or run without a quota. Those rules live
 * in src/lib/outbound.ts and src/lib/rate-limit.ts, shared with every other
 * app that proxies user URLs.
 */

type AppEnv = { Bindings: Env };

const SAFE_UPSTREAM_CT = /^application\/([\w.+-]+\+)?json|^text\/event-stream/i;
const REQUESTS_PER_MINUTE = 60;
const RATE_WINDOW_MS = 60_000;

const app = new Hono<AppEnv>();

app.options('/api/*', (c) => c.body(null, 204));

app.all('/api/*', async (c) => {
  const request = c.req.raw;
  const url = new URL(request.url);

  if (request.method !== 'GET' && request.method !== 'POST' && request.method !== 'HEAD') {
    return jsonError('Method not allowed', 405);
  }

  const limit = await limitRequest(
    c.env,
    `rl:validator:${getClientIP(request)}`,
    REQUESTS_PER_MINUTE,
    RATE_WINDOW_MS,
  );
  if (!limit.allowed) {
    return new Response(JSON.stringify({ error: 'Rate limit exceeded. Try again shortly.' }), {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(limit.retryAfter),
      },
    });
  }

  const target = (url.searchParams.get('target') || c.env.DEFAULT_TARGET || '').replace(/\/+$/, '');
  if (!target) return jsonError('Missing ?target=<api-base-url>', 400);

  const rest = url.pathname.slice('/api'.length) || '/';
  const query = new URLSearchParams(url.searchParams);
  query.delete('target');
  const upstreamUrl = `${target}${rest}${query.toString() ? `?${query.toString()}` : ''}`;

  // Prefer a caller-provided auth header, else build one from X-User-Token.
  const headers = new Headers();
  const contentType = request.headers.get('content-type');
  if (contentType) headers.set('Content-Type', contentType);
  const accept = request.headers.get('accept');
  if (accept) headers.set('Accept', accept);

  const isAnthropic = /anthropic/i.test(target);
  const incomingAuth = request.headers.get('authorization');
  const incomingKey = request.headers.get('x-api-key');
  const userToken = (request.headers.get('X-User-Token') || '').trim();
  if (incomingAuth) {
    headers.set('Authorization', incomingAuth);
  } else if (incomingKey) {
    headers.set('x-api-key', incomingKey);
  } else if (userToken) {
    if (isAnthropic) headers.set('x-api-key', userToken);
    else headers.set('Authorization', `Bearer ${userToken}`);
  }

  if (isAnthropic) {
    headers.set('anthropic-version', request.headers.get('anthropic-version') || '2023-06-01');
  }
  const beta = request.headers.get('anthropic-beta');
  if (beta) headers.set('anthropic-beta', beta);

  const opened = await forwardValidatorRequest(upstreamUrl, {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'HEAD' ? null : request.body,
    allowedHosts: parseAllowedHosts(c.env.ALLOWED_TARGETS),
  });
  if (!opened.ok) return jsonError(opened.message, opened.status);

  const upstream = opened.response;
  const out = new Headers();
  const upstreamType = upstream.headers.get('content-type') || '';
  // Never let a crafted ?target= pick a scriptable type on this origin.
  out.set(
    'Content-Type',
    SAFE_UPSTREAM_CT.test(upstreamType) ? upstreamType : 'application/octet-stream',
  );
  out.set('X-Content-Type-Options', 'nosniff');
  out.set('Content-Security-Policy', "default-src 'none'");
  out.set('Cache-Control', 'no-store');

  return new Response(upstream.body, { status: upstream.status, headers: out });
});

function jsonError(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}

export const validatorApp = app;
export default app;
