import { Hono } from 'hono';

import type { Env } from '../../env.ts';
import { aiChatJSON, resolveAiModel } from '../../lib/ai/client.ts';
import { verifyJWT } from '../../lib/auth/jwt.ts';
import { openPublicUrl, readCapped } from '../../lib/outbound.ts';
import { limitRequest } from '../../lib/rate-limit.ts';
import { getClientIP } from '../../lib/validator.ts';
import {
  clearInterviewSessionCookie,
  getInterviewSession,
  interviewSessionCookie,
  interviewUsernameFromEmail,
  normalizeInterviewUser,
  signInterviewSession,
  verifyInterviewPassword,
} from './auth.ts';

/**
 * Interview — the private two-user prep workspace behind `interview.hasit.in`.
 *
 * The app itself is a static Vite SPA. This Worker router replaces the old
 * Next.js route handlers: auth, JD import and the model tasks. Model calls go
 * through `ai.hasit.in/v1` with `AI_KEY_INTERVIEW`; no provider key exists in
 * this codebase.
 */

type AppEnv = { Bindings: Env };

const RATE_WINDOW_MS = 60_000;
const LOGIN_PER_MINUTE = 10;
const LLM_PER_MINUTE = 30;
const FETCH_PER_MINUTE = 20;
const MAX_BODY_BYTES = 128 * 1024;
const LLM_TIMEOUT_MS = 45_000;

export interface CheatsheetLLM {
  pitch: string;
  qa: { round?: string; question: string; bullets: string[] }[];
  gaps: string[];
  askThem: string[];
}

export interface ReviewLLM {
  score: number;
  band: 'Strong' | 'Developing' | 'Needs work';
  strengths: string[];
  improvements: string[];
  memory: { title: string; star: string; tags: string[] }[];
  improvedAnswers: { question: string; improved: string }[];
}

interface LlmRound {
  id: string;
  name: string;
  questions: { text: string; type?: string; link?: string }[];
}

const ROUND_SPEC = `Rounds in fixed order:
- r1 "Recruiter screen": motivation, pitch, why-this-company, readiness. 2 questions.
- r2 "Hiring manager deep-dive": ownership scope, past impact stories, working style. 3 questions.
- r3 craft round — name it by roleFamily (pm: "Product sense & execution", swe: "System design & tradeoffs", data: "Analytics & metrics thinking", design: "Craft & critique", generic: "Skills deep-dive"): grounded in THIS JD's actual scope/keywords. 3 questions.
- r4 "Bar raiser": failure, influence, curveball. 2 questions.

When roleFamily is "swe", include a "link" field on each r3 coding/system-design question pointing to a real LeetCode problem URL (e.g. https://leetcode.com/problems/two-sum/) that matches the question's difficulty and topic. Use only well-known LeetCode problems. For non-swe roles, omit "link".`;

const app = new Hono<AppEnv>();

function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

function error(message: string, status: number) {
  return json({ ok: false, error: message }, status);
}

function declaredTooLarge(c: { req: { header(name: string): string | undefined } }): boolean {
  const declared = Number(c.req.header('content-length') ?? '');
  return Number.isFinite(declared) && declared > MAX_BODY_BYTES;
}

async function allow(c: { env: Env; req: { raw: Request } }, bucket: string, limit: number) {
  return limitRequest(c.env, `rl:interview:${bucket}:${getClientIP(c.req.raw)}`, limit, RATE_WINDOW_MS);
}

app.get('/health', (c) => c.json({ status: 'ok', app: 'interview' }));

app.post('/api/auth/login', async (c) => {
  const limit = await allow(c, 'login', LOGIN_PER_MINUTE);
  if (!limit.allowed) {
    return json({ ok: false, error: 'Too many attempts. Try again shortly.' }, 429, {
      'Retry-After': String(limit.retryAfter),
    });
  }
  if (declaredTooLarge(c)) return error('Request body too large.', 413);

  const body = (await c.req.json().catch(() => null)) as
    | { username?: unknown; password?: unknown }
    | null;
  const username = normalizeInterviewUser(body?.username);
  const password = String(body?.password ?? '');
  if (!username || !password) return error('Enter username and password.', 400);

  const valid = await verifyInterviewPassword(c.env, username, password);
  if (!valid) return error('Invalid username or password.', 401);

  const token = await signInterviewSession(c.env, username);
  return json(
    { ok: true, username },
    200,
    { 'Set-Cookie': interviewSessionCookie(token, c.env.ENVIRONMENT) },
  );
});

app.post('/api/auth/logout', (c) =>
  json({ ok: true }, 200, { 'Set-Cookie': clearInterviewSessionCookie(c.env.ENVIRONMENT) }),
);

/**
 * Google sign-in. The SPA exchanges the auth.hasit.in callback code for an
 * access token, then posts it here. That token proves the Google identity;
 * this route derives a username and issues the same local session cookie the
 * password form uses. There is no email allowlist — the AI gateway enforces
 * the token/credit budget on every model call.
 */
app.post('/api/auth/google', async (c) => {
  const limit = await allow(c, 'login', LOGIN_PER_MINUTE);
  if (!limit.allowed) {
    return json({ ok: false, error: 'Too many attempts. Try again shortly.' }, 429, {
      'Retry-After': String(limit.retryAfter),
    });
  }

  const header = c.req.header('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return error('Google sign-in required.', 401);

  const payload = await verifyJWT(header.slice(7), c.env);
  if (!payload || payload.app !== 'interview' || payload.email_verified !== true) {
    return error('Google sign-in expired. Try again.', 401);
  }

  const username = interviewUsernameFromEmail(payload.email);
  if (!username) return error('Google did not return an email address.', 403);

  const token = await signInterviewSession(c.env, username, {
    email: payload.email,
    sub: payload.sub,
  });
  return json(
    { ok: true, username },
    200,
    { 'Set-Cookie': interviewSessionCookie(token, c.env.ENVIRONMENT) },
  );
});

app.get('/api/auth/me', async (c) => {
  const session = await getInterviewSession(c.req.raw, c.env);
  if (!session) return error('Not authenticated.', 401);
  return c.json({ ok: true, user: { username: session.username } });
});

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

app.post('/api/jd/fetch', async (c) => {
  const session = await getInterviewSession(c.req.raw, c.env);
  if (!session) return error('Unauthorized — please sign in.', 401);

  const limit = await allow(c, 'jd', FETCH_PER_MINUTE);
  if (!limit.allowed) {
    return json({ ok: false, error: 'Rate limited — try again in a minute.' }, 429, {
      'Retry-After': String(limit.retryAfter),
    });
  }
  if (declaredTooLarge(c)) return error('Request body too large.', 413);

  const body = (await c.req.json().catch(() => null)) as { url?: unknown } | null;
  const rawUrl = String(body?.url ?? '');
  if (!/^https?:\/\//i.test(rawUrl)) return error('Invalid URL.', 400);

  let text = '';
  const direct = await openPublicUrl(rawUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TalkPrep/0.1)' },
    timeoutMs: 15_000,
    maxRedirects: 3,
  });
  if (direct.ok) {
    const page = await readCapped(direct.response, 2 * 1024 * 1024);
    if (page.ok) text = htmlToText(page.text).slice(0, 20_000);
  }

  // JS-rendered or bot-blocked pages get one reader-proxy attempt.
  if (text.length < 200) {
    const jina = await openPublicUrl(`https://r.jina.ai/${rawUrl}`, {
      headers: { Accept: 'text/plain' },
      allowedHosts: ['r.jina.ai'],
      timeoutMs: 20_000,
      maxRedirects: 2,
    });
    if (jina.ok) {
      const page = await readCapped(jina.response, 2 * 1024 * 1024);
      if (page.ok) {
        const cleaned = page.text
          .replace(/^.*?(#{1,3}\s|Title:|Job Description|Job Title)/m, '$1')
          .trim();
        if (cleaned.length > text.length) text = cleaned.slice(0, 20_000);
      }
    }
  }

  if (!text) return error('Could not extract text from that URL.', 502);
  return c.json({ ok: true, text });
});

type LlmTask =
  | { task: 'questions'; jd: string; role: string; rounds: string[] }
  | { task: 'cheatsheet'; jd: string; role: string; qa: unknown[] }
  | { task: 'followUp'; jd: string; roundName: string; question: string; answer: string; questionNum: number }
  | { task: 'review'; jd: string; role: string; qa: unknown[]; notes: string; stories: unknown[] }
  | { task: 'refine'; jd: string; role: string; question: string; current: string; message: string; stories: unknown[] };

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function list(value: unknown, max: number): unknown[] {
  return Array.isArray(value) ? value.slice(0, max) : [];
}

async function runTask(env: Env, task: LlmTask): Promise<Response> {
  const common = { key: env.AI_KEY_INTERVIEW, model: resolveAiModel(env) };

  if (task.task === 'questions') {
    const jd = task.jd.slice(0, 6_000);
    const selected = task.rounds.length ? task.rounds : ['all'];
    const reply = await aiChatJSON<{ roleFamily?: string; rounds: LlmRound[] }>(env, undefined, {
      ...common,
      timeoutMs: LLM_TIMEOUT_MS,
      messages: [
        {
          role: 'system',
          content: `You are a principal-level interviewer designing a complete interview loop tailored to one JD and candidate. Return ONLY JSON with shape {"roleFamily":"pm|swe|data|design|generic","rounds":[{"id":"r1","name":"...","questions":[{"text":"...","type":"behavioral|role|stretch","link":"https://leetcode.com/problems/..."}]}]}.\n${ROUND_SPEC}\nQuestions must reference the JD's real scope and keywords, ramp difficulty within each round, and never be generic filler. Only include the requested round ids.`,
        },
        {
          role: 'user',
          content: `Role: ${task.role}\nJob description:\n${jd}\n\nRequested rounds: ${selected.join(', ')}`,
        },
      ],
    });
    if (!reply.ok) return error(reply.message, reply.status);

    const wanted = selected.includes('all') ? null : new Set(selected);
    const rounds = (reply.data.rounds ?? [])
      .filter((round) => round?.id && Array.isArray(round.questions) && round.questions.length)
      .filter((round) => !wanted || wanted.has(round.id))
      .map((round) => ({
        id: round.id,
        name: round.name || 'Interview round',
        questions: round.questions
          .filter((question) => question?.text)
          .map((question, index) => ({
            id: `${round.id}_q${index + 1}`,
            text: question.text,
            type: question.type || 'role',
            link: question.link || undefined,
          })),
      }));
    if (!rounds.length) return error('The model returned no interview rounds.', 502);
    return json({ ok: true, roleFamily: reply.data.roleFamily || 'generic', rounds });
  }

  if (task.task === 'cheatsheet') {
    const reply = await aiChatJSON<CheatsheetLLM>(env, undefined, {
      ...common,
      timeoutMs: LLM_TIMEOUT_MS,
      messages: [
        {
          role: 'system',
          content: `You are an elite interview coach. Return ONLY JSON with keys: "pitch" (30-second first-person pitch in the candidate's own voice, built strictly from their answers), "qa" (array of {question, bullets:[3-5 crisp talk-track bullets derived from THEIR answer, keep their real numbers/projects], round: echo the round name given in input}), "gaps" (weak or missing areas to patch before the interview), "askThem" (3 smart questions tailored to this JD). Never invent employers, projects or metrics not present in the transcript.`,
        },
        {
          role: 'user',
          content: `Role: ${task.role}\nJD summary:\n${task.jd.slice(0, 4_000)}\n\nCandidate transcript:\n${JSON.stringify(task.qa)}`,
        },
      ],
    });
    if (!reply.ok) return error(reply.message, reply.status);
    return json({ ok: true, cheatsheet: reply.data });
  }

  if (task.task === 'followUp') {
    const reply = await aiChatJSON<{ text: string; type: string }>(env, undefined, {
      ...common,
      timeoutMs: 25_000,
      messages: [
        {
          role: 'system',
          content: `You are a principal-level interviewer conducting a live interview. The candidate just answered a question. Generate the NEXT follow-up question based on their answer. Return ONLY JSON: {"text":"...","type":"behavioral|role|stretch"}.

Rules:
- Probe deeper into weaknesses, vague claims, or missing metrics in their answer.
- If the answer was strong, challenge them with a harder variant or a "what if" scenario.
- Never repeat the same question. Never ask something they already answered.
- Keep it conversational — this is a dialogue, not an interrogation.
- The goal is to score the candidate: probe for depth, specificity, and self-awareness.
- For role/case rounds, push for concrete numbers, tradeoffs, and edge cases.
- For behavioral rounds, use the STAR method: dig into Situation, Task, Action, Result.
- If the answer was empty/skipped, ask the original question from a different angle.`,
        },
        {
          role: 'user',
          content: `JD summary:\n${task.jd.slice(0, 4_000)}\n\nRound: ${task.roundName}\nQuestion ${task.questionNum}: ${task.question}\nCandidate answer: ${task.answer || '(skipped)'}\n\nGenerate the next follow-up question.`,
        },
      ],
    });
    if (!reply.ok) return error(reply.message, reply.status);
    return json({ ok: true, followUp: reply.data });
  }

  if (task.task === 'review') {
    const reply = await aiChatJSON<ReviewLLM>(env, undefined, {
      ...common,
      timeoutMs: LLM_TIMEOUT_MS,
      messages: [
        {
          role: 'system',
          content: `You are an elite interview coach reviewing a completed mock interview. Return ONLY JSON with keys:
- "score": integer 0-100 (be honest, calibrate against a strong senior bar)
- "band": one of "Strong" | "Developing" | "Needs work"
- "strengths": 3-5 crisp bullets grounded in THEIR actual answers
- "improvements": 3-5 specific, actionable things to improve before the real interview
- "memory": 2-4 STAR stories derived from THEIR answers, each {title, star (2-3 sentences, keep their real numbers/projects), tags:[2-3 short keywords]}
- "improvedAnswers": for each answered question, an improved version {question, improved} that adds metrics, specifics, and clear structure (STAR/structured) using the collective context of the JD, all their answers, and their existing stories
Never invent employers, projects, or metrics not present in the transcript. If an answer was skipped, mark improved as "Skipped — prepare a structured answer.".
If the candidate has existing stories, reuse similar ones to strengthen answers instead of inventing new ones.`,
        },
        {
          role: 'user',
          content: `Role: ${task.role}\nJD summary:\n${task.jd.slice(0, 4_000)}\n\nCandidate transcript:\n${JSON.stringify(task.qa)}\n\nSelf-reflection notes:\n${task.notes || '(none)'}\n\nExisting stories:\n${task.stories.length ? JSON.stringify(task.stories) : '(none)'}\n\nProduce the review.`,
        },
      ],
    });
    if (!reply.ok) return error(reply.message, reply.status);
    return json({ ok: true, review: reply.data });
  }

  const reply = await aiChatJSON<{ improved: string }>(env, undefined, {
    ...common,
    timeoutMs: 30_000,
    messages: [
      {
        role: 'system',
        content: `You are an interview coach helping a candidate improve ONE answer. Return ONLY JSON {"improved":"..."}. Apply the user's request to the current answer (shorten, add metrics, restructure, change tone, fix vagueness). Stay truthful — never invent employers, projects, or numbers not already implied by the context. Use the JD, role, and the candidate's existing stories for grounding. Reuse similar stories where relevant instead of inventing.`,
      },
      {
        role: 'user',
        content: `Role: ${task.role}\nJD summary:\n${task.jd.slice(0, 3_000)}\n\nQuestion: ${task.question}\nCurrent answer:\n${task.current}\n\nUser request: ${task.message}\n\nExisting stories:\n${task.stories.length ? JSON.stringify(task.stories) : '(none)'}\n\nReturn the improved answer.`,
      },
    ],
  });
  if (!reply.ok) return error(reply.message, reply.status);
  return json({ ok: true, improved: reply.data?.improved || task.current });
}

app.post('/api/llm', async (c) => {
  const session = await getInterviewSession(c.req.raw, c.env);
  if (!session) return error('Unauthorized — please sign in.', 401);

  const limit = await allow(c, 'llm', LLM_PER_MINUTE);
  if (!limit.allowed) {
    return json({ ok: false, error: 'Rate limited — try again in a minute.' }, 429, {
      'Retry-After': String(limit.retryAfter),
    });
  }
  if (declaredTooLarge(c)) return error('Request body too large.', 413);

  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return error('Invalid request body.', 400);

  const jd = str(body.jd);
  const role = str(body.role);
  switch (body.task) {
    case 'questions':
      return runTask(c.env, {
        task: 'questions',
        jd,
        role,
        rounds: list(body.rounds, 8).map(str),
      });
    case 'cheatsheet':
      return runTask(c.env, { task: 'cheatsheet', jd, role, qa: list(body.qa, 14) });
    case 'followUp':
      return runTask(c.env, {
        task: 'followUp',
        jd,
        roundName: str(body.roundName),
        question: str(body.question),
        answer: str(body.answer),
        questionNum: Number(body.questionNum) || 1,
      });
    case 'review':
      return runTask(c.env, {
        task: 'review',
        jd,
        role,
        qa: list(body.qa, 16),
        notes: str(body.notes),
        stories: list(body.stories, 12),
      });
    case 'refine':
      return runTask(c.env, {
        task: 'refine',
        jd,
        role,
        question: str(body.question),
        current: str(body.current),
        message: str(body.message),
        stories: list(body.stories, 12),
      });
    default:
      return error('Unknown task.', 400);
  }
});

export const interviewApp = app;
export default app;
