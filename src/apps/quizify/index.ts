import { Hono } from 'hono';
import type { Env } from '../../env.ts';
import { handleAgentsRequest } from '../../../apps/quizify/functions/_agents-core.ts';

type AppEnv = { Bindings: Env };
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const ALLOWED_MODELS = new Set([
  'mistral-large-latest', 'mistral-medium-2508', 'mistral-medium-2505',
  'mistral-medium-latest', 'mistral-small-latest', 'mistral-small-2506',
  'voxtral-mini-tts-2603', 'voxtral-mini-transcribe-2602',
]);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function validateChat(body: unknown): string | null {
  if (!body || typeof body !== 'object') return 'Request body must be a JSON object.';
  const value = body as Record<string, unknown>;
  if (typeof value.model === 'string' && !ALLOWED_MODELS.has(value.model)) return `Model '${value.model}' is not in the server allowlist.`;
  if (Array.isArray(value.messages) && value.messages.length > 30) return 'Too many messages in conversation payload (max 30).';
  if (value.messages && !Array.isArray(value.messages)) return "'messages' must be an array.";
  if (typeof value.max_tokens === 'number' && value.max_tokens > 4096) return 'max_tokens exceeds allowable limit (max 4096).';
  return null;
}

async function chat(c: { req: { raw: Request }; env: Env }) {
  if (c.req.raw.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const body = await c.req.raw.json().catch(() => null);
  const error = validateChat(body);
  if (error) return json({ error: `Invalid request payload: ${error}` }, 400);
  if (!c.env.MISTRAL_API_KEY) return json({ error: 'Default provider unavailable — no server-side Mistral key configured.' }, 502);
  try {
    const upstream = await fetch('https://api.mistral.ai/v1/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.env.MISTRAL_API_KEY}` }, body: JSON.stringify(body),
    });
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  } catch { return json({ error: 'Upstream Mistral request failed.' }, 502); }
}

async function fetchSource(c: { req: { raw: Request } }) {
  if (c.req.raw.method !== 'GET') return new Response('Method not allowed', { status: 405 });
  const target = new URL(c.req.raw.url).searchParams.get('url');
  if (!target) return json({ error: 'Missing url query param' }, 400);
  try {
    const upstream = await fetch(target, { headers: { 'User-Agent': 'Quizify/1.0', Accept: 'text/html,application/xhtml+xml' } });
    return new Response(await upstream.text(), { status: upstream.ok ? 200 : upstream.status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' } });
  } catch { return json({ error: 'Proxy fetch failed' }, 502); }
}

async function tts(c: { req: { raw: Request }; env: Env }) {
  if (c.req.raw.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!c.env.MISTRAL_API_KEY) return json({ error: 'MISTRAL_API_KEY not configured.' }, 502);
  const body = await c.req.raw.json().catch(() => null) as { text?: string; voiceId?: string; responseFormat?: string } | null;
  if (!body?.text) return json({ error: 'text is required' }, 400);
  try {
    const upstream = await fetch('https://api.mistral.ai/v1/audio/speech', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.env.MISTRAL_API_KEY}` }, body: JSON.stringify({ model: 'voxtral-mini-tts-2603', input: body.text, voice_id: body.voiceId ?? 'gb_jane_neutral', response_format: body.responseFormat ?? 'mp3', stream: false }) });
    if (!upstream.ok) return json({ error: 'TTS upstream failed' }, upstream.status);
    const data = await upstream.json() as { audio_data: string };
    const binary = Uint8Array.from(atob(data.audio_data), (char) => char.charCodeAt(0));
    const contentType = body.responseFormat === 'wav' ? 'audio/wav' : body.responseFormat === 'flac' ? 'audio/flac' : body.responseFormat === 'opus' ? 'audio/opus' : 'audio/mpeg';
    return new Response(binary, { headers: { 'Content-Type': contentType } });
  } catch { return json({ error: 'TTS request failed.' }, 502); }
}

async function stt(c: { req: { raw: Request }; env: Env }) {
  if (c.req.raw.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!c.env.MISTRAL_API_KEY) return json({ error: 'MISTRAL_API_KEY not configured.' }, 502);
  const body = await c.req.raw.json().catch(() => null) as { audio?: string; format?: string } | null;
  if (!body?.audio) return json({ error: 'audio base64 is required' }, 400);
  try {
    const binary = Uint8Array.from(atob(body.audio), (char) => char.charCodeAt(0));
    const mimeType = body.format === 'wav' ? 'audio/wav' : body.format === 'mp4' ? 'audio/mp4' : 'audio/webm';
    const formData = new FormData();
    formData.append('file', new Blob([binary], { type: mimeType }), `recording.${body.format ?? 'webm'}`);
    formData.append('model', 'voxtral-mini-2602');
    const upstream = await fetch('https://api.mistral.ai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${c.env.MISTRAL_API_KEY}` }, body: formData });
    if (!upstream.ok) return json({ error: 'STT upstream failed' }, upstream.status);
    const result = await upstream.json() as { text: string };
    return json({ text: result.text });
  } catch { return json({ error: 'STT request failed.' }, 502); }
}

async function voiceFeedback(c: { req: { raw: Request }; env: Env }) {
  if (c.req.raw.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!c.env.MISTRAL_API_KEY) return json({ error: 'MISTRAL_API_KEY not configured.' }, 502);
  const body = await c.req.raw.json().catch(() => null) as { conceptTitle?: string; question?: string; answer?: string; grade?: string; rationale?: string } | null;
  if (!body?.conceptTitle || !body.question || !body.answer || !body.grade) return json({ error: 'conceptTitle, question, answer, and grade are required' }, 400);
  const prompt = `You are a supportive, high-clarity voice tutor. Concept: "${body.conceptTitle}". Question: "${body.question}". Student answer: "${body.answer}". Grade: ${body.grade.toUpperCase()}. Explanation: "${body.rationale ?? ''}". Generate one or two plain spoken sentences directly addressing the student. No markdown.`;
  try {
    const upstream = await fetch('https://api.mistral.ai/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.env.MISTRAL_API_KEY}` }, body: JSON.stringify({ model: 'mistral-small-latest', messages: [{ role: 'user', content: prompt }], max_tokens: 150 }) });
    if (!upstream.ok) return json({ error: 'Feedback generation failed' }, upstream.status);
    const result = await upstream.json() as { choices?: Array<{ message?: { content?: string } }> };
    return json({ feedback: result.choices?.[0]?.message?.content?.trim() || 'Good effort! Let’s keep reviewing.' });
  } catch { return json({ error: 'Voice feedback request failed.' }, 502); }
}

async function bookSummary(c: { req: { raw: Request }; env: Env }) {
  if (c.req.raw.method !== 'GET') return new Response('Method not allowed', { status: 405 });
  const url = new URL(c.req.raw.url);
  const title = url.searchParams.get('title');
  if (!title) return new Response('Missing title parameter', { status: 400 });
  const slug = title.toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').trim();
  const candidates = [
    `https://blinkist.com/en/books/${slug}`,
    `https://jamesclear.com/books/${slug}`,
    `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`,
  ];
  for (const candidate of candidates) {
    try {
      const host = new URL(candidate).hostname;
      if (!['blinkist.com', 'jamesclear.com', 'en.wikipedia.org'].some((allowed) => host === allowed || host.endsWith(`.${allowed}`))) continue;
      const response = await fetch(candidate, { headers: { 'User-Agent': 'Quizify/1.0', Accept: 'text/html,application/xhtml+xml' } });
      if (response.ok) {
        const text = await response.text();
        if (text.length > 300) return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' } });
      }
    } catch { /* try the next source */ }
  }
  return new Response('No book summary found', { status: 404 });
}

async function agents(c: { req: { raw: Request }; env: Env }) {
  if (c.req.raw.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const body = await c.req.raw.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Request body must be a JSON object.' }, 400);
  return handleAgentsRequest(body as Parameters<typeof handleAgentsRequest>[0], c.env.MISTRAL_API_KEY ?? '');
}

export const quizifyApp = new Hono<AppEnv>();
quizifyApp.post('/api/chat', (c) => chat(c));
quizifyApp.get('/api/fetch', (c) => fetchSource(c));
quizifyApp.post('/api/tts', (c) => tts(c));
quizifyApp.post('/api/stt', (c) => stt(c));
quizifyApp.post('/api/voice-feedback', (c) => voiceFeedback(c));
quizifyApp.get('/api/book-summary', (c) => bookSummary(c));
quizifyApp.post('/api/agents', (c) => agents(c));
