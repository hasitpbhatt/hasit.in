/**
 * The one way a first-party app talks to a model.
 *
 * Every call lands on the gateway's own `/v1` router in-process, so the
 * request runs the real auth, rate limit, tier gate and metering code instead
 * of a parallel "internal" path. No provider keys live in app code: callers
 * pass a gateway API token or the learner's scoped Hasit access token.
 *
 * The alternative — each app calling a provider endpoint with its own key — is
 * how this repo ended up with three LLM clients, three retry stories and three
 * secret rotations. Callers now share one client.
 */

import type { Hono } from 'hono';

import { D1AiStateStore } from '../../apps/ai/state-store.ts';
import type { Bindings } from '../../../apps/ai/functions/lib/types.ts';
import type { Env } from '../../env.ts';

/** Pinned default. `AI_APP_MODEL` overrides it without a code change. */
export const DEFAULT_AI_MODEL = 'deepseek-v4-1-flash';

const GATEWAY_ORIGIN = 'https://ai.hasit.in';
const CHAT_PATH = '/v1/chat/completions';
const MODELS_PATH = '/v1/models';
const DEFAULT_TIMEOUT_MS = 60_000;
const MODELS_TTL_MS = 5 * 60_000;
const MAX_ERROR_DETAIL = 300;

export type AiRole = 'system' | 'user' | 'assistant';

export interface AiMessage {
  role: AiRole;
  /** Plain text, or OpenAI-style multimodal parts (text + image_url). */
  content: unknown;
}

export interface AiModel {
  id: string;
  capabilities: string[];
  access_tier?: string;
}

export type AiErrorCode =
  | 'not_configured'
  | 'unauthorized'
  | 'out_of_credits'
  | 'rate_limited'
  | 'model_not_found'
  | 'upstream_error'
  | 'empty_reply'
  | 'invalid_json';

export interface AiFailure {
  ok: false;
  code: AiErrorCode;
  status: number;
  message: string;
  retryAfter?: number;
}

export interface AiUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface AiReply {
  ok: true;
  content: string;
  usage?: AiUsage;
}

export interface AiChatOptions {
  /** Gateway credential: an `fl_…` token or a scoped learner JWT. */
  key: string | undefined;
  messages: AiMessage[];
  model?: string;
  maxTokens?: number;
  temperature?: number;
  /** Ask the gateway for a JSON object (`response_format`). */
  json?: boolean;
  timeoutMs?: number;
  /**
   * Hint for the gateway's total failover-walk deadline (ms). The gateway
   * clamps it to its own maximum; omit for the gateway default. First-party
   * callers with long generations (Quizify) pass a larger value so slow-but-
   * healthy configs finish instead of dying at the default cap.
   */
  deadlineMs?: number;
  signal?: AbortSignal;
}

/** Internal deadline hint header read by the gateway's /v1 handler. */
function deadlineHeaders(options: AiChatOptions): Record<string, string> {
  return options.deadlineMs === undefined
    ? {}
    : { 'x-freellm-deadline-ms': String(Math.max(0, Math.trunc(options.deadlineMs))) };
}

/** Minimal ExecutionContext shape shared by Workers and Hono's request context. */
export interface AiExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

/** Minimal ExecutionContext for calls made outside a request handler (tests). */
const TEST_CONTEXT: AiExecutionContext = {
  waitUntil() {},
  passThroughOnException() {},
};

let modelsCache: { at: number; models: AiModel[] } | null = null;

export function resolveAiModel(env: Pick<Env, 'AI_APP_MODEL'>): string {
  const configured = env.AI_APP_MODEL?.trim();
  return configured || DEFAULT_AI_MODEL;
}

/** Strips a ```json fence the model may add despite `response_format`. */
export function parseJsonContent<T>(content: string): T | null {
  const trimmed = content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const candidate = fenced ? fenced[1] : trimmed;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    return null;
  }
}

function failure(status: number, code: AiErrorCode, message: string, retryAfter?: number): AiFailure {
  return { ok: false, status, code, message, ...(retryAfter === undefined ? {} : { retryAfter }) };
}

async function readDetail(response: Response): Promise<string> {
  const text = await response.text().catch(() => '');
  if (!text) return '';
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
    const nested = typeof parsed.error === 'object' ? parsed.error?.message : parsed.error;
    const value = nested ?? parsed.message;
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, MAX_ERROR_DETAIL);
  } catch {
    /* not JSON */
  }
  return text.slice(0, MAX_ERROR_DETAIL);
}

function mapFailure(status: number, detail: string, retryAfter: number | undefined): AiFailure {
  if (status === 403) {
    return failure(403, 'unauthorized', detail || 'This account cannot use the selected model.');
  }
  if (status === 401) {
    return failure(401, 'unauthorized', 'The AI token for this app is not valid.');
  }
  if (status === 402) {
    return failure(402, 'out_of_credits', 'The AI account is out of credits.');
  }
  if (status === 429) {
    return failure(429, 'rate_limited', 'The AI gateway is busy right now.', retryAfter);
  }
  if (status === 404) {
    return failure(404, 'model_not_found', detail || 'That model is not in the pool.');
  }
  return failure(502, 'upstream_error', detail || 'The AI gateway request failed.');
}

/**
 * The exact app that serves `https://ai.hasit.in/v1`.
 *
 * The shared client does not re-implement the gateway. It imports `v1App` —
 * the same router, error handlers, auth, rate limit and metering the public
 * AI host runs — and dispatches into it in-process. That makes the AI backend
 * common across every app instead of a per-app copy.
 *
 * The import is lazy because pulling the gateway graph into module evaluation
 * would make every tool and test that merely imports this file load the whole
 * provider/metering stack.
 */
let gateway: Hono<{ Bindings: Bindings }> | null = null;
let gatewayLoading: Promise<Hono<{ Bindings: Bindings }>> | null = null;

async function getGateway(): Promise<Hono<{ Bindings: Bindings }>> {
  if (gateway) return gateway;
  gatewayLoading ??= (async () => {
    const { v1App } = await import('../../../apps/ai/functions/v1/[[route]].ts');
    gateway = v1App as unknown as Hono<{ Bindings: Bindings }>;
    return gateway;
  })();
  return gatewayLoading;
}

async function dispatch(
  env: Env,
  request: Request,
  ctx: AiExecutionContext,
): Promise<Response> {
  const bindings: Bindings = {
    ...env,
    APP_BASE_PATH: '',
    freellm_sessions: new D1AiStateStore(env.DB),
  } as Bindings;
  const app = await getGateway();
  return app.fetch(request, bindings, ctx as unknown as ExecutionContext);
}

interface GatewayResponse {
  ok: true;
  response: Response;
}

async function send(
  env: Env,
  ctx: AiExecutionContext,
  path: string,
  init: RequestInit,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<GatewayResponse | AiFailure> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const response = await dispatch(
      env,
      new Request(`${GATEWAY_ORIGIN}${path}`, { ...init, signal: combined }),
      ctx,
    );
    return { ok: true, response };
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return failure(
      504,
      'upstream_error',
      aborted ? 'The AI gateway request timed out.' : 'The AI gateway request failed.',
    );
  }
}

/**
 * Non-streaming chat. Returns the assistant text plus upstream usage, or a
 * failure every caller can render without re-implementing status mapping.
 */
export async function aiChat(
  env: Env,
  ctx: AiExecutionContext | undefined,
  options: AiChatOptions,
): Promise<AiReply | AiFailure> {
  if (!options.key) {
    return failure(503, 'not_configured', 'No AI token is configured for this app.');
  }
  const model = options.model?.trim() || resolveAiModel(env);
  const sent = await send(
    env,
    ctx ?? TEST_CONTEXT,
    CHAT_PATH,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${options.key}`,
        ...deadlineHeaders(options),
      },
      body: JSON.stringify({
        model,
        messages: options.messages,
        ...(options.json ? { response_format: { type: 'json_object' } } : {}),
        ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
        ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
      }),
    },
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    options.signal,
  );
  if (!sent.ok) return sent;

  const { response } = sent;
  if (!response.ok) {
    return mapFailure(response.status, await readDetail(response), Number(response.headers.get('Retry-After')) || undefined);
  }
  const data = (await response.json().catch(() => null)) as
    | { choices?: Array<{ message?: { content?: unknown } }>; usage?: Partial<AiUsage> }
    | null;
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    return failure(502, 'empty_reply', 'The model returned an empty reply.');
  }
  return { ok: true, content: content.trim(), usage: normalizeUsage(data?.usage) };
}

/** Streams the upstream SSE body through untouched, for typed-out UIs. */
export async function aiChatStream(
  env: Env,
  ctx: AiExecutionContext | undefined,
  options: AiChatOptions & { includeUsage?: boolean },
): Promise<{ ok: true; response: Response } | AiFailure> {
  if (!options.key) {
    return failure(503, 'not_configured', 'No AI token is configured for this app.');
  }
  const model = options.model?.trim() || resolveAiModel(env);
  const sent = await send(
    env,
    ctx ?? TEST_CONTEXT,
    CHAT_PATH,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: `Bearer ${options.key}`,
        ...deadlineHeaders(options),
      },
      body: JSON.stringify({
        model,
        messages: options.messages,
        stream: true,
        ...(options.includeUsage === false ? {} : { stream_options: { include_usage: true } }),
        ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
        ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
      }),
    },
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    options.signal,
  );
  if (!sent.ok) return sent;
  if (!sent.response.ok) {
    return mapFailure(
      sent.response.status,
      await readDetail(sent.response),
      Number(sent.response.headers.get('Retry-After')) || undefined,
    );
  }
  return { ok: true, response: sent.response };
}

/**
 * Structured output. Non-streaming because the gateway only supports
 * `response_format` on non-streaming requests, and retried once when the model
 * still returns something JSON.parse rejects.
 */
export async function aiChatJSON<T>(
  env: Env,
  ctx: AiExecutionContext | undefined,
  options: AiChatOptions,
): Promise<{ ok: true; data: T; usage?: AiUsage } | AiFailure> {
  if (!options.key) {
    return failure(503, 'not_configured', 'No AI token is configured for this app.');
  }
  const model = options.model?.trim() || resolveAiModel(env);
  let lastContent = '';

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const messages: AiMessage[] = attempt === 0
      ? options.messages
      : [
          ...options.messages,
          { role: 'assistant', content: lastContent.slice(0, 2_000) },
          {
            role: 'user',
            content: 'That reply was not valid JSON. Reply with the same content as one valid JSON object and nothing else.',
          },
        ];
    const sent = await send(
      env,
      ctx ?? TEST_CONTEXT,
      CHAT_PATH,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${options.key}`,
          ...deadlineHeaders(options),
        },
        body: JSON.stringify({
          model,
          messages,
          response_format: { type: 'json_object' },
          ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
          ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
        }),
      },
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      options.signal,
    );
    if (!sent.ok) return sent;

    const { response } = sent;
    if (!response.ok) {
      return mapFailure(
        response.status,
        await readDetail(response),
        Number(response.headers.get('Retry-After')) || undefined,
      );
    }
    const body = (await response.json().catch(() => null)) as
      | { choices?: Array<{ message?: { content?: unknown } }>; usage?: Partial<AiUsage> }
      | null;
    const content = body?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      return failure(502, 'empty_reply', 'The model returned an empty reply.');
    }
    lastContent = content;
    const parsed = parseJsonContent<T>(content);
    if (parsed !== null) {
      return { ok: true, data: parsed, usage: normalizeUsage(body?.usage) };
    }
  }

  return failure(502, 'invalid_json', 'The model did not return valid JSON.');
}

/** The pool catalogue, cached briefly so a request never pays for it twice. */
export async function aiModels(
  env: Env,
  ctx: AiExecutionContext | undefined,
): Promise<AiModel[] | AiFailure> {
  const now = Date.now();
  if (modelsCache && now - modelsCache.at < MODELS_TTL_MS) return modelsCache.models;

  const sent = await send(env, ctx ?? TEST_CONTEXT, MODELS_PATH, { method: 'GET' }, 10_000, undefined);
  if (!sent.ok) return sent;
  if (!sent.response.ok) {
    return mapFailure(sent.response.status, await readDetail(sent.response), undefined);
  }
  const body = (await sent.response.json().catch(() => null)) as
    | { data?: Array<{ id?: unknown; capabilities?: unknown; access_tier?: unknown }> }
    | null;
  const models = (body?.data ?? [])
    .filter((entry): entry is { id: string; capabilities?: unknown; access_tier?: unknown } =>
      typeof entry?.id === 'string')
    .map((entry) => ({
      id: entry.id,
      capabilities: Array.isArray(entry.capabilities)
        ? entry.capabilities.filter((tag): tag is string => typeof tag === 'string')
        : [],
      ...(typeof entry.access_tier === 'string' ? { access_tier: entry.access_tier } : {}),
    }));

  modelsCache = { at: now, models };
  return models;
}

/** Test seam for the module-level catalogue cache. */
export function clearAiModelsCache(): void {
  modelsCache = null;
}

function normalizeUsage(usage: Partial<AiUsage> | undefined): AiUsage | undefined {
  if (
    !usage
    || typeof usage.prompt_tokens !== 'number'
    || typeof usage.completion_tokens !== 'number'
    || typeof usage.total_tokens !== 'number'
  ) {
    return undefined;
  }
  return {
    prompt_tokens: usage.prompt_tokens,
    completion_tokens: usage.completion_tokens,
    total_tokens: usage.total_tokens,
  };
}
