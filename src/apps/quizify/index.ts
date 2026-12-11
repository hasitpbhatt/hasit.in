import { Hono } from 'hono';

import type { Env } from '../../env.ts';
import type { AiMessage } from '../../lib/ai/client.ts';
import { aiChat, aiChatStream, resolveAiModel } from '../../lib/ai/client.ts';
import { authMiddleware } from '../../lib/auth/middleware.ts';
import { openPublicUrl, readCapped } from '../../lib/outbound.ts';
import { limitRequest } from '../../lib/rate-limit.ts';
import { getClientIP } from '../../lib/validator.ts';

/**
 * Quizify — the study notebook behind `quizify.hasit.in`.
 *
 * The browser app is entirely static. These three routes are the only
 * server-side surface: one model call, one page fetch, one book-summary
 * lookup. All three are rate limited per client IP and all three go through
 * the same shared outbound/AI code as every other app.
 *
 * The model call deliberately ignores the `model` the browser sends and uses
 * the pool alias pinned in `AI_APP_MODEL`. Keeping the client's provider config
 * as one alias means no vendor name reaches the server at all.
 */

type AppEnv = { Bindings: Env };

const CHAT_PER_MINUTE = 60;
const FETCH_PER_MINUTE = 30;
const RATE_WINDOW_MS = 60_000;
const FETCH_TIMEOUT_MS = 8_000;
const FETCH_MAX_BYTES = 2 * 1024 * 1024;
const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 64_000;
const MAX_BODY_BYTES = 256 * 1024;
const MAX_TOKENS_CAP = 8_000;

const BOOK_HOSTS = ['blinkist.com', 'jamesclear.com', 'getabstracts.com', 'wikipedia.org'] as const;
const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

const app = new Hono<AppEnv>();

function jsonError(message: string, status: number, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

function aiError(reply: { status: number; message: string; retryAfter?: number }) {
  return jsonError(
    reply.message,
    reply.status,
    reply.retryAfter === undefined ? {} : { 'Retry-After': String(reply.retryAfter) },
  );
}

async function allow(c: { env: Env; req: { raw: Request } }, bucket: string, limit: number) {
  return limitRequest(c.env, `rl:quizify:${bucket}:${getClientIP(c.req.raw)}`, limit, RATE_WINDOW_MS);
}

function parseMessages(raw: unknown): AiMessage[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_MESSAGES) return null;
  const messages: AiMessage[] = [];
  let chars = 0;
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return null;
    const role = (entry as { role?: unknown }).role;
    const content = (entry as { content?: unknown }).content;
    if (role !== 'system' && role !== 'user' && role !== 'assistant') return null;
    if (typeof content !== 'string') return null;
    chars += content.length;
    if (chars > MAX_MESSAGE_CHARS) return null;
    messages.push({ role, content });
  }
  return messages;
}

app.post('/api/chat', authMiddleware<Env>('quizify'), async (c) => {
  // Refresh tokens also carry an app claim, but cannot identify a learner to the gateway.
  const learner = c.get('user');
  if (!learner?.sub || !learner.email) return jsonError('A learner access token is required.', 401);
  const learnerToken = c.req.header('Authorization')!.slice('Bearer '.length);
  const limit = await allow(c, 'chat', CHAT_PER_MINUTE);
  if (!limit.allowed) {
    return jsonError('Rate limit exceeded. Try again shortly.', 429, {
      'Retry-After': String(limit.retryAfter),
    });
  }

  const declared = Number(c.req.header('content-length') ?? '');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return jsonError('Request body too large.', 413);
  }

  const body = (await c.req.json().catch(() => null)) as
    | { messages?: unknown; max_tokens?: unknown; temperature?: unknown; stream?: unknown; response_format?: unknown }
    | null;
  const messages = parseMessages(body?.messages);
  if (!messages) {
    return jsonError('Invalid request payload: messages must be 1-40 text messages.', 400);
  }

  const maxTokens =
    typeof body?.max_tokens === 'number' && Number.isFinite(body.max_tokens)
      ? Math.min(Math.max(Math.trunc(body.max_tokens), 64), MAX_TOKENS_CAP)
      : undefined;
  const temperature =
    typeof body?.temperature === 'number' && body.temperature >= 0 && body.temperature <= 2
      ? body.temperature
      : undefined;
  const wantsJson =
    !!body?.response_format
    && typeof body.response_format === 'object'
    && (body.response_format as { type?: unknown }).type === 'json_object';

  if (body?.stream === true) {
    const reply = await aiChatStream(c.env, c.executionCtx, {
      key: learnerToken,
      model: resolveAiModel(c.env),
      messages,
      maxTokens,
      temperature,
      timeoutMs: 120_000,
      deadlineMs: 110_000,
    });
    if (!reply.ok) return aiError(reply);
    return new Response(reply.response.body, {
      status: reply.response.status,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
    });
  }

  const reply = await aiChat(c.env, c.executionCtx, {
    key: learnerToken,
    model: resolveAiModel(c.env),
    messages,
    maxTokens,
    temperature,
    json: wantsJson,
    timeoutMs: 120_000,
    deadlineMs: 110_000,
  });
  if (!reply.ok) return aiError(reply);

  return c.json({
    id: 'chatcmpl-quizify',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: resolveAiModel(c.env),
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: reply.content },
        finish_reason: 'stop',
      },
    ],
    usage: reply.usage,
  });
});

app.get('/api/fetch', async (c) => {
  const limit = await allow(c, 'fetch', FETCH_PER_MINUTE);
  if (!limit.allowed) {
    return jsonError('Rate limit exceeded. Try again shortly.', 429, {
      'Retry-After': String(limit.retryAfter),
    });
  }

  const target = c.req.query('url');
  if (!target) return jsonError('Missing url query param', 400);

  const opened = await openPublicUrl(target, {
    headers: BROWSER_HEADERS,
    timeoutMs: FETCH_TIMEOUT_MS,
  });
  if (!opened.ok) return jsonError(opened.message, opened.status);

  const body = await readCapped(opened.response, FETCH_MAX_BYTES);
  if (!body.ok) return jsonError(body.message, body.status);

  return new Response(body.text, {
    status: opened.response.ok ? 200 : opened.response.status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .trim();
}

async function searchExa(env: Env, title: string, author: string | null): Promise<string | null> {
  const apiKey = env.EXA_API_KEY;
  if (!apiKey) return null;

  const query = author ? `${title} ${author} book summary` : `${title} book summary`;
  const opened = await openPublicUrl('https://api.exa.ai/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify({ query, numResults: 3, type: 'auto', useAutoprompt: true }),
    allowedHosts: ['api.exa.ai'],
    timeoutMs: 10_000,
  });
  if (!opened.ok) return null;

  const data = (await opened.response.json().catch(() => null)) as
    | { results?: Array<{ text?: unknown }> }
    | null;
  const contents = (data?.results ?? [])
    .map((result) => (typeof result.text === 'string' ? result.text : ''))
    .filter((text) => text.length > 100)
    .join('\n\n');
  return contents || null;
}

app.get('/api/book-summary', async (c) => {
  const limit = await allow(c, 'book', FETCH_PER_MINUTE);
  if (!limit.allowed) {
    return jsonError('Rate limit exceeded. Try again shortly.', 429, {
      'Retry-After': String(limit.retryAfter),
    });
  }

  const title = c.req.query('title')?.trim();
  const author = c.req.query('author')?.trim() || null;
  if (!title) return jsonError('Missing title parameter', 400);

  const titleSlug = slugify(title);
  const authorSlug = author ? slugify(author) : '';
  const candidates = [
    ...(authorSlug ? [`https://blinkist.com/en/books/${authorSlug}/${titleSlug}`] : []),
    `https://blinkist.com/en/books/${titleSlug}`,
    `https://jamesclear.com/books/${titleSlug}`,
    `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`,
  ];

  for (const candidate of candidates) {
    const opened = await openPublicUrl(candidate, {
      headers: { 'User-Agent': 'Quizify/1.0 (research tool)', Accept: 'text/html,application/xhtml+xml' },
      allowedHosts: BOOK_HOSTS,
      timeoutMs: 8_000,
      maxRedirects: 2,
    });
    if (!opened.ok) continue;
    const body = await readCapped(opened.response, FETCH_MAX_BYTES);
    if (body.ok && body.text.length > 300) {
      return new Response(body.text, {
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
      });
    }
  }

  const exa = await searchExa(c.env, title, author);
  if (exa) {
    return new Response(exa, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
    });
  }

  return jsonError('No book summary found', 404);
});

app.get('/health', (c) => c.json({ status: 'ok', app: 'quizify' }));

export const quizifyApp = app;
export default app;
