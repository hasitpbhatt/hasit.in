#!/usr/bin/env node
// Browser smoke coverage for the Hasit AI SPA.
//
// Serves the built `apps/ai/dist` bundle (plus root shared theme assets) on a
// local port, mocks the API in-process, and drives mobile Chromium through the
// high-risk journeys: signed-out/signed-in headers, starter credits, cost
// estimate, tool disclosure + tool execution, send + reload history, public
// Validate credential masking, session expiry, and sign-out confirmation.
//
// Usage:
//   npm --prefix apps/ai run build
//   npm --prefix apps/ai run test:browser
//
// Requires Playwright (resolved from env PLAYWRIGHT_MODULE, local node_modules,
// or a sibling app's node_modules) and a Chromium binary (CHROMIUM_PATH or
// /usr/bin/chromium).

import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const appRoot = path.resolve(scriptDir, '..')
const repoRoot = path.resolve(appRoot, '..', '..')
const distDir = path.join(appRoot, 'dist')
const publicDir = path.join(repoRoot, 'public')
const indexPath = path.join(distDir, 'index.html')
const screenshotDir = process.env.SMOKE_SCREENSHOT_DIR || path.join(os.tmpdir(), 'hasit-ai-smoke')

if (!existsSync(indexPath)) {
  console.error('Build the app first: npm --prefix apps/ai run build')
  process.exit(2)
}

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE,
    'playwright',
    path.join(repoRoot, 'apps/fitness/node_modules/playwright'),
    path.join(repoRoot, 'apps/quizify/node_modules/playwright'),
  ].filter(Boolean)
  for (const candidate of candidates) {
    try {
      return require(candidate)
    } catch {
      // try the next location
    }
  }
  throw new Error('Playwright is required (set PLAYWRIGHT_MODULE or install playwright)')
}

function findChromium() {
  return [
    process.env.CHROMIUM_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ].filter(Boolean).find((candidate) => existsSync(candidate)) ?? null
}

const { chromium } = loadPlaywright()
const executablePath = findChromium()
if (!executablePath) throw new Error('Chromium not found (set CHROMIUM_PATH)')

const now = Date.now()
const USER = {
  id: 'user_smoke',
  email: 'smoke@example.com',
  username: 'smokeuser',
  display_name: 'Smoke User',
  avatar_url: null,
  referral_code: 'smokecode',
  balance_credits: 10_000,
  role: 'user',
  tier: 'free',
  email_verified: 1,
  referred_by: null,
  created_at: now,
  updated_at: now,
}

const validateRequests = []

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
  })
}

function sendSse(res, events) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  for (const event of events) res.write(`data: ${JSON.stringify(event)}\n\n`)
  res.write('data: [DONE]\n\n')
  res.end()
}

function authorized(req) {
  return req.headers.authorization === 'Bearer smoke-token'
}

const MODELS = [{
  slug: 'smoke-model',
  label: 'Smoke Model',
  description: 'A model for browser smoke tests',
  capabilities: ['tools'],
  context_window: 128_000,
  max_output_tokens: 4096,
  flat_rate_credits: 2000,
  routing: 'round_robin',
  access_tier: 'free',
  scoped_only: 0,
  status: 'live',
  provider_count: 1,
}]

function surfaceSuffix(surface) {
  if (surface === 'responses') return '/responses'
  if (surface === 'anthropic') return '/messages'
  if (surface === 'decisions') return '/decisions'
  return '/chat/completions'
}

async function handleApi(req, res, url) {
  const pathname = url.pathname

  if (pathname === '/api/me') {
    if (!authorized(req)) return sendJson(res, 401, { error: 'unauthorized', message: 'Sign in to continue.' })
    return sendJson(res, 200, { user: USER })
  }
  if (pathname === '/api/auth/logout') return sendJson(res, 200, { ok: true })

  if (pathname === '/api/validate' && req.method === 'POST') {
    const raw = await readBody(req)
    let input = {}
    try { input = JSON.parse(raw) } catch { /* invalid body is echoed below */ }
    validateRequests.push(input)
    const surface = typeof input.surface === 'string' ? input.surface : 'chat'
    return sendJson(res, 200, {
      ok: true,
      latencyMs: 12,
      status: 200,
      category: 'success',
      message: 'Connection, authentication, model, and response format checks passed.',
      debug: {
        request: {
          method: 'POST',
          url: `https://api.example.com/v1${surfaceSuffix(surface)}`,
          headers: {
            Authorization: 'Bearer super-secret-validate-key',
            'x-api-key': 'super-secret-validate-key',
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            model: input.model ?? 'smoke-model',
            input: input.prompt ?? '',
            surface,
          }),
        },
        response: {
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ok: true }),
          truncated: false,
        },
        finalUrl: `https://api.example.com/v1${surfaceSuffix(surface)}`,
      },
    })
  }

  if (pathname === '/api/models' && req.method === 'GET') {
    return sendJson(res, 200, { models: MODELS })
  }

  if (!authorized(req)) {
    return sendJson(res, 401, { error: 'unauthorized', message: 'Sign in to continue.' })
  }

  if (pathname === '/api/chat/estimate' && req.method === 'POST') {
    return sendJson(res, 200, {
      estimated_credits: 1234,
      sufficient: true,
      spendable: 10_000,
      max_tokens: 4096,
      model: 'smoke-model',
    })
  }

  if (pathname === '/api/chat' && req.method === 'POST') {
    const raw = await readBody(req)
    const body = raw ? JSON.parse(raw) : {}
    const messages = Array.isArray(body.messages) ? body.messages : []
    const lastUserIndex = messages.reduce((index, message, i) => (message.role === 'user' ? i : index), -1)
    const afterLastUser = lastUserIndex >= 0 ? messages.slice(lastUserIndex + 1) : []
    const hasToolResult = afterLastUser.some((message) => message.role === 'tool')
    const lastUser = lastUserIndex >= 0 ? messages[lastUserIndex] : null
    const toolsSent = Array.isArray(body.tools) && body.tools.length > 0
    if (toolsSent && !hasToolResult && /time/i.test(String(lastUser?.content ?? ''))) {
      return sendSse(res, [
        {
          choices: [{
            delta: {
              tool_calls: [{
                index: 0,
                id: 'call_smoke_time',
                type: 'function',
                function: { name: 'get_current_time', arguments: '{}' },
              }],
            },
            finish_reason: 'tool_calls',
          }],
        },
        { type: 'usage', input: 10, output: 5, total: 15, source: 'reported' },
        {
          type: 'settled',
          credits_charged: 5,
          balance: { global: 9995, scoped: 0 },
          status: 'completed',
          model: 'Smoke Model',
          provider: 'Smoke Provider',
          latency_ms: 10,
          request_id: body.request_id ?? 'req_tool',
        },
      ])
    }
    const reply = hasToolResult ? 'It is time.' : `Mock reply: ${String(messages[messages.length - 1]?.content ?? '')}`
    return sendSse(res, [
      { choices: [{ delta: { content: reply } }] },
      { type: 'usage', input: 10, output: 5, total: 15, source: 'reported' },
      {
        type: 'settled',
        credits_charged: 15,
        balance: { global: 9980, scoped: 0 },
        status: 'completed',
        model: 'Smoke Model',
        provider: 'Smoke Provider',
        latency_ms: 10,
        request_id: body.request_id ?? 'req_normal',
      },
    ])
  }

  if (pathname === '/api/ledger') return sendJson(res, 200, { entries: [] })
  if (pathname === '/api/earn') {
    return sendJson(res, 200, {
      verified: true,
      checkin: {
        checked_in_today: false,
        streak: 0,
        streak_if_checked_in: 1,
        today_reward: 50_000,
        calendar: [],
        milestones: [],
        next_milestone: null,
      },
      streak_freezes: 0,
      freeze_used_today: false,
      referral: {
        code: 'smokecode',
        link: `http://${req.headers.host}/r/smokecode`,
        qualified: 0,
        pending: 1,
        total_earned: 75_000,
        reward: 500_000,
        milestones: [
          { type: 'signup', label: 'Friend verifies their account', referrer_reward: 50_000, referred_reward: 50_000 },
          { type: 'day1_checkin', label: "Friend's first check-in", referrer_reward: 25_000, referred_reward: 25_000 },
          { type: 'tenure_7', label: '7 days after signup', referrer_reward: 200_000, referred_reward: 200_000 },
          { type: 'tokens_200k', label: 'Friend uses 200k Pool tokens', referrer_reward: 225_000, referred_reward: 225_000 },
        ],
        rows: [{
          username: 'frienduser',
          status: 'waiting',
          reward: null,
          earned: 75_000,
          tenure_days: 0,
          tokens_used: 0,
          progress_pct: 15,
          milestone: { tenure_days: 7, tokens: 200_000 },
          milestones: [
            { type: 'signup', label: 'Friend verifies their account', referrer_reward: 50_000, referred_reward: 50_000, paid: true, paid_at: now },
            { type: 'day1_checkin', label: "Friend's first check-in", referrer_reward: 25_000, referred_reward: 25_000, paid: true, paid_at: now },
            { type: 'tenure_7', label: '7 days after signup', referrer_reward: 200_000, referred_reward: 200_000, paid: false, paid_at: null },
            { type: 'tokens_200k', label: 'Friend uses 200k Pool tokens', referrer_reward: 225_000, referred_reward: 225_000, paid: false, paid_at: null },
          ],
        }],
      },
      tasks: [],
    })
  }
  if (pathname === '/api/usage') {
    const filterKey = url.searchParams.get('token_id')
    const filterSurface = url.searchParams.get('surface')
    const matches =
      (filterKey === null || filterKey === 'tok_smoke') &&
      (filterSurface === null || filterSurface === 'responses')
    return sendJson(res, 200, {
      totals: matches
        ? { credits_spent: 1234, messages: 2, tokens_reported: 100 }
        : { credits_spent: 0, messages: 0, tokens_reported: 0 },
      balance: { global: 10_000, scoped: 0, total: 10_000 },
      filters: { token_id: filterKey, surface: filterSurface },
      per_model: matches
        ? [{
            model: 'smoke-model',
            messages: 2,
            credits: 1234,
            tokens: 100,
            input_tokens: 60,
            output_tokens: 40,
            flat_rate_messages: 0,
          }]
        : [],
      per_key: matches
        ? [{
            token_id: 'tok_smoke',
            key_label: 'laptop',
            token_prefix: 'fl_smok…',
            messages: 2,
            credits: 1234,
            tokens: 100,
            input_tokens: 60,
            output_tokens: 40,
            flat_rate_messages: 0,
          }]
        : [],
      per_surface: matches
        ? [{
            surface: 'responses',
            messages: 2,
            credits: 1234,
            tokens: 100,
            input_tokens: 60,
            output_tokens: 40,
            flat_rate_messages: 0,
          }]
        : [],
      daily: matches
        ? [{ day: new Date(now).toISOString().slice(0, 10), credits: 1234, messages: 2 }]
        : [],
      burn: { avg_daily: 176, days_remaining: 56, window_days: 7 },
      recent: matches
        ? [{
            request_id: 'req_smoke_usage',
            model: 'smoke-model',
            provider: 'Smoke Provider',
            source: 'reported',
            status: 'completed',
            input_tokens: 60,
            output_tokens: 40,
            total_tokens: 100,
            credits_charged: 1234,
            latency_ms: 12,
            created_at: now,
            key_mode: 'pool',
            token_id: 'tok_smoke',
            key_label: 'laptop',
            token_prefix: 'fl_smok…',
            surface: 'responses',
          }]
        : [],
    })
  }
  if (pathname === '/api/tokens') {
    return sendJson(res, 200, {
      tokens: [{
        id: 'tok_smoke',
        label: 'laptop',
        token_prefix: 'fl_smok…',
        last_used_at: now,
        created_at: now,
      }],
    })
  }
  if (pathname === '/api/leaderboards/typing') {
    return sendJson(res, 200, {
      week_start: now - (now % (7 * 86_400_000)),
      entries: [{
        user_id: 'user_smoke',
        username: 'smokeuser',
        avatar_url: null,
        best_wpm: 90,
        achieved_at: now,
      }],
    })
  }
  if (pathname === '/api/leaderboards/memory') {
    return sendJson(res, 200, {
      week_start: now - (now % (7 * 86_400_000)),
      entries: [{
        user_id: 'user_smoke',
        username: 'smokeuser',
        avatar_url: null,
        best_moves: 7,
        achieved_at: now,
      }],
    })
  }
  if (pathname === '/api/leaderboards/streak') {
    return sendJson(res, 200, {
      entries: [{
        user_id: 'user_smoke',
        username: 'smokeuser',
        avatar_url: null,
        streak: 6,
      }],
    })
  }
  if (pathname === '/api/leaderboards/referrals') {
    return sendJson(res, 200, {
      entries: [{
        user_id: 'user_smoke',
        username: 'smokeuser',
        avatar_url: null,
        qualified_count: 1,
      }],
    })
  }
  if (pathname === '/api/promos/mine') return sendJson(res, 200, { redemptions: [] })
  if (pathname === '/api/games/status') {
    return sendJson(res, 200, {
      earned_today: 0,
      games: {
        typing: { plays_left: 3, plays_cap: 3 },
        memory: { plays_left: 2, plays_cap: 2 },
      },
      level: {
        level: 1,
        xp: 0,
        max_level: 6,
        next_xp: 6000,
        next_level: { level: 2, xp: 6000, reward: 15000 },
        pending: null,
      },
      clear: { done: false, ready: false, reward: 7000, needs: ['typing', 'memory'] },
      typing_tiers: [],
      memory_tiers: [],
    })
  }
  return sendJson(res, 404, { error: 'not_found', message: `No route for ${pathname}` })
}

function serveStatic(req, res, url) {
  let pathname
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    res.writeHead(400)
    res.end('bad path')
    return
  }
  if (pathname === '/') pathname = '/index.html'
  const candidates = [path.join(distDir, pathname), path.join(publicDir, pathname)]
  let file = null
  for (const candidate of candidates) {
    if (!candidate.startsWith(distDir) && !candidate.startsWith(publicDir)) continue
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      file = candidate
      break
    }
  }
  if (!file && path.extname(pathname) === '') file = indexPath
  if (!file) {
    res.writeHead(404)
    res.end('not found')
    return
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' })
  res.end(readFileSync(file))
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url).catch((error) => {
      console.error('[mock api]', error)
      sendJson(res, 500, { error: 'mock_failed', message: String(error) })
    })
    return
  }
  serveStatic(req, res, url)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address()
const origin = `http://127.0.0.1:${port}`

mkdirSync(screenshotDir, { recursive: true })
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--no-sandbox'],
})

const failures = []
const pageErrors = []
const results = []

async function check(name, fn) {
  try {
    await fn()
    results.push(`PASS ${name}`)
    console.log(`PASS ${name}`)
  } catch (error) {
    failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
    console.log(`FAIL ${name}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
}

function watch(page, label) {
  page.on('pageerror', (error) => pageErrors.push(`${label} pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') {
      const text = message.text()
      if (/adsbygoogle|googlesyndication|fonts\.googleapis|fonts\.gstatic|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|Failed to load resource: net::ERR/.test(text)) return
      // The session-expiry scenarios deliberately answer with 401, which
      // Chromium logs as a failed resource.
      if (/Failed to load resource: the server responded with a status of 401/.test(text)) return
      pageErrors.push(`${label} console.error: ${text}`)
    }
  })
}

const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
const REAL_TOKEN_KEY = 'freellm_access_token'

try {
  // ----------------------------------------------------------- signed-out
  const signedOutContext = await browser.newContext(mobile)
  const signedOutPage = await signedOutContext.newPage()
  watch(signedOutPage, 'signed-out')
  await signedOutPage.goto(`${origin}/`, { waitUntil: 'networkidle' })

  await check('signed-out mobile header shows Sign in, menu trigger, and no bottom nav', async () => {
    assert.equal(await signedOutPage.locator('header').getByRole('link', { name: 'Sign in' }).isVisible(), true)
    assert.equal(await signedOutPage.locator('button[aria-label="Open menu"]').isVisible(), true)
    assert.equal(await signedOutPage.getByRole('button', { name: 'Sign out' }).count(), 0)
    assert.equal(await signedOutPage.locator('nav[aria-label="Primary mobile"]').count(), 0)
  })
  await signedOutPage.locator('button[aria-label="Open menu"]').click()
  await check('signed-out mobile menu offers Google sign in', async () => {
    const dialog = signedOutPage.locator('[role="dialog"]')
    const link = dialog.getByRole('link', { name: 'Sign in with Google' })
    await link.waitFor({ timeout: 3000 })
    assert.equal(await link.isVisible(), true)
  })
  await signedOutPage.screenshot({ path: path.join(screenshotDir, 'smoke-signed-out-menu.png') })
  await signedOutContext.close()

  // ------------------------------------------------------------ signed-in
  const signedInContext = await browser.newContext(mobile)
  await signedInContext.addInitScript(([key]) => {
    try { localStorage.setItem(key, 'smoke-token') } catch { /* ignore */ }
  }, [REAL_TOKEN_KEY])
  const page = await signedInContext.newPage()
  watch(page, 'signed-in')
  await page.goto(`${origin}/dashboard`, { waitUntil: 'networkidle' })

  await check('signed-in mobile header has bottom nav with aria-current on the active link', async () => {
    const bottom = page.locator('nav[aria-label="Primary mobile"]')
    assert.equal(await bottom.isVisible(), true)
    const active = bottom.locator('a[aria-current="page"]')
    assert.equal(await active.count(), 1)
    assert.equal((await active.innerText()).trim(), 'Home')
    assert.equal(await page.locator('button[aria-label="Open menu"]').isVisible(), true)
  })

  await page.locator('button[aria-label="Open menu"]').click()
  await check('signed-in mobile menu shows account and Sign out', async () => {
    const dialog = page.locator('[role="dialog"]')
    const account = dialog.getByText('smokeuser').first()
    const signOut = dialog.getByRole('button', { name: 'Sign out' })
    await account.waitFor({ timeout: 3000 })
    await signOut.waitFor({ timeout: 3000 })
    assert.equal(await account.isVisible(), true)
    assert.equal(await signOut.isVisible(), true)
    assert.equal(await dialog.getByRole('link', { name: /Providers/ }).isVisible(), true)
    assert.equal(await dialog.getByRole('link', { name: /Trust/ }).isVisible(), true)
  })
  await page.locator('button[aria-label="Close menu"]').click()
  await page.waitForTimeout(250)

  await page.goto(`${origin}/chat`, { waitUntil: 'networkidle' })
  await page.waitForSelector('#chat-input')

  await check('chat shows the starter-credit banner and the cost estimate hint', async () => {
    assert.equal(await page.getByText(/You have 10,000 credits/).isVisible(), true)
    await page.fill('#chat-input', 'hello')
    await page.waitForFunction(
      () => document.querySelector('#chat-cost-hint')?.textContent?.includes('1,234 cr'),
      null,
      { timeout: 4000 },
    )
    const hint = await page.locator('#chat-cost-hint').innerText()
    assert.match(hint, /this message ≈ 1,234 cr/, 'cost is stated before sending')
    assert.match(hint, /questions left/, 'credits are translated into task terms')
    assert.match(hint, /10,000 cr/, 'balance stays visible')
  })

  await check('tools toggle and model details disclose browser tool state', async () => {
    const toggle = page.locator('button[aria-pressed]').first()
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true')
    assert.match((await toggle.innerText()).trim(), /Tools on/)
    await page.locator('button[aria-label="Show model details"]').click()
    const details = page.locator('#chat-model-details')
    assert.equal(await details.isVisible(), true)
    const text = await details.innerText()
    assert.match(text, /Browser tools enabled \(time, this page\)/)
    assert.match(text, /flat 2,000 cr if usage unreported/)
  })

  await check('tool calls disclose Arguments and Result details and recover through a full tool round', async () => {
    await page.fill('#chat-input', 'What time is it?')
    await page.getByRole('button', { name: 'Send' }).click()
    await page.locator('summary', { hasText: 'Result' }).first().waitFor({ timeout: 5000 })
    assert.equal(await page.getByText('get_current_time').first().isVisible(), true)
    assert.equal(await page.getByText('It is time.').isVisible(), true)

    const argumentsSummary = page.locator('summary', { hasText: 'Arguments' }).first()
    await argumentsSummary.click()
    const argumentsBody = argumentsSummary.locator('xpath=following-sibling::pre')
    assert.equal(await argumentsBody.isVisible(), true)
    assert.equal((await argumentsBody.innerText()).trim(), '{}')

    const resultSummary = page.locator('summary', { hasText: 'Result' }).first()
    await resultSummary.click()
    const resultBody = resultSummary.locator('xpath=following-sibling::pre')
    assert.equal(await resultBody.isVisible(), true)
    assert.match(await resultBody.innerText(), /"iso":/)
  })

  await check('a sent message and its reply survive a full page reload', async () => {
    await page.fill('#chat-input', 'Hello history')
    await page.getByRole('button', { name: 'Send' }).click()
    await page.getByText('Mock reply: Hello history', { exact: true }).waitFor({ timeout: 5000 })
    await page.waitForFunction(
      () => (localStorage.getItem('freellm:chat:history:v1:user_smoke') ?? '').includes('Hello history'),
      null,
      { timeout: 5000 },
    )
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForSelector('#chat-input')
    assert.equal(await page.getByText('Hello history', { exact: true }).isVisible(), true)
    assert.equal(await page.getByText('Mock reply: Hello history', { exact: true }).isVisible(), true)
    assert.equal(await page.getByText('get_current_time').first().isVisible(), true)
    await page.screenshot({ path: path.join(screenshotDir, 'smoke-chat-mobile.png') })
  })

  await check('new-chat confirmation is a keyboard-dismissable modal and clears saved history', async () => {
    await page.getByRole('button', { name: 'New chat' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: 'Start a new chat' }).waitFor({ timeout: 3000 })
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached', timeout: 3000 })
    assert.equal(await page.getByText('Hello history', { exact: true }).isVisible(), true)

    await page.getByRole('button', { name: 'New chat' }).click()
    await dialog.getByRole('button', { name: 'Start new chat' }).click()
    await page.getByText(/You have 10,000 credits/).waitFor({ timeout: 3000 })
    assert.equal(await page.getByText('Hello history', { exact: true }).count(), 0)
    assert.equal(
      await page.evaluate(() => localStorage.getItem('freellm:chat:history:v1:user_smoke')),
      null,
    )
  })

  await check('signing out lands on the login confirmation route and clears the token', async () => {
    await page.goto(`${origin}/dashboard`, { waitUntil: 'networkidle' })
    await page.locator('button[aria-label="Open menu"]').click()
    await page.locator('[role="dialog"]').getByRole('button', { name: 'Sign out' }).click()
    await page.waitForURL((url) => url.pathname === '/login' && url.searchParams.get('signed_out') === '1', { timeout: 5000 })
    await page.getByText('You have been signed out.').waitFor({ timeout: 5000 })
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), REAL_TOKEN_KEY), null)
  })
  await signedInContext.close()

  // ------------------------------------ usage attribution + leaderboards
  const featureContext = await browser.newContext(mobile)
  await featureContext.addInitScript(([key]) => {
    try {
      localStorage.setItem(key, 'smoke-token')
      localStorage.setItem('freellm_earn_onboarding_done', 'true')
    } catch { /* ignore */ }
  }, [REAL_TOKEN_KEY])
  const featurePage = await featureContext.newPage()
  watch(featurePage, 'features')

  await featurePage.goto(`${origin}/usage?key=tok_smoke`, { waitUntil: 'networkidle' })
  await check('usage page shows per-key/per-surface attribution and honors the key filter', async () => {
    await featurePage.getByRole('heading', { name: 'By key' }).waitFor({ timeout: 5000 })
    const mainText = await featurePage.locator('main').innerText()
    assert.match(mainText, /BY KEY/i)
    assert.match(mainText, /laptop/)
    assert.match(mainText, /BY SURFACE/i)
    assert.match(mainText, /Responses/)
    assert.match(mainText, /Smoke Provider/)
    assert.match(mainText, /7 calendar days/)
    assert.equal(
      await featurePage.locator('select[aria-label="Filter usage by API key"]').inputValue(),
      'tok_smoke',
    )
    assert.match(mainText, /Showing laptop · all surfaces\./)
  })

  await featurePage.goto(`${origin}/developers`, { waitUntil: 'networkidle' })
  await check('API key list links each key to filtered usage', async () => {
    const link = featurePage.getByRole('link', { name: 'View usage for laptop' })
    await link.waitFor({ timeout: 5000 })
    assert.equal(await link.getAttribute('href'), '/usage?key=tok_smoke')
  })

  await featurePage.goto(`${origin}/earn`, { waitUntil: 'networkidle' })
  await check('referral tile shows partial milestone earnings breakdown', async () => {
    await featurePage.getByRole('button', { name: 'Expand Invite Friends' }).click()
    await featurePage.getByText('frienduser').waitFor({ timeout: 5000 })
    const text = await featurePage.locator('main').innerText()
    assert.match(text, /\+75,000 \/ 500,000 cr/)
    assert.match(text, /Friend verifies their account \+50,000/)
    assert.match(text, /Friend's first check-in \+25,000/)
    assert.match(text, /15%/)
  })
  await check('leaderboards auto-refresh on read and reset weekStart when switching to a non-weekly tab', async () => {
    await featurePage.getByRole('button', { name: 'Show more ways to earn' }).click()
    const tile = featurePage.getByRole('button', { name: 'Expand Leaderboards' })
    await tile.waitFor({ timeout: 5000 })
    await tile.click()
    await featurePage.getByText('Week of', { exact: false }).waitFor({ timeout: 5000 })
    const typingRow = featurePage.locator('[role="listitem"]').filter({ hasText: 'smokeuser' })
    await typingRow.first().waitFor({ timeout: 5000 })
    assert.match(await typingRow.first().innerText(), /90/)
    await featurePage.getByRole('tab', { name: /Streak/ }).click()
    await featurePage.locator('[role="listitem"]').filter({ hasText: 'smokeuser' }).filter({ hasText: '6' }).first().waitFor({ timeout: 5000 })
    assert.equal(await featurePage.getByText('Week of', { exact: false }).count(), 0)
  })
  await featureContext.close()

  // ----------------------------------------- verification gate (unverified)
  const unverifiedContext = await browser.newContext(mobile)
  await unverifiedContext.addInitScript(([key]) => {
    try {
      localStorage.setItem(key, 'smoke-token')
      localStorage.setItem('freellm_earn_onboarding_done', 'true')
    } catch { /* ignore */ }
  }, [REAL_TOKEN_KEY])
  const unverifiedPage = await unverifiedContext.newPage()
  watch(unverifiedPage, 'unverified')
  await unverifiedPage.route('**/api/me', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ user: { ...USER, email_verified: 0 } }),
  }))
  await unverifiedPage.route('**/api/earn', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      verified: false,
      checkin: {
        checked_in_today: false,
        streak: 0,
        streak_if_checked_in: 1,
        today_reward: 50_000,
        calendar: [],
        milestones: [],
        next_milestone: null,
      },
      streak_freezes: 0,
      freeze_used_today: false,
      referral: { code: 'smokecode', link: `${origin}/r/smokecode`, qualified: 0, pending: 0, total_earned: 0, reward: 500_000, milestones: [], rows: [] },
      tasks: [],
    }),
  }))
  await unverifiedPage.goto(`${origin}/earn`, { waitUntil: 'networkidle' })
  await check('unverified Earn gate explains Google verification without a dead email-link flow', async () => {
    await unverifiedPage.getByText('Email verification required for smoke@example.com').waitFor({ timeout: 5000 })
    assert.equal(await unverifiedPage.getByText('Refresh status').isVisible(), true)
    const link = unverifiedPage.getByRole('link', { name: 'Sign in again with Google →' })
    assert.equal(await link.getAttribute('href'), '/login?next=%2Fearn')
    const text = await unverifiedPage.locator('main').innerText()
    assert.ok(!/verification link|check your inbox/i.test(text))
  })
  await unverifiedContext.close()

  // ------------------------------------------------------------- Validate
  const validateContext = await browser.newContext(mobile)
  const validatePage = await validateContext.newPage()
  watch(validatePage, 'validate')
  await validatePage.goto(`${origin}/validate`, { waitUntil: 'networkidle' })

  await check('Validate surfaces switch from the hash and mask credentials until revealed', async () => {
    const anthropicRadio = validatePage.locator('input[type="radio"][value="anthropic"]')
    await anthropicRadio.check()
    assert.equal(new URL(validatePage.url()).hash, '#surface-anthropic')
    await validatePage.locator('input[placeholder="https://api.example.com/v1"]').fill('https://api.example.com/v1')
    await validatePage.locator('input[type="password"]').fill('super-secret-validate-key')
    await validatePage.locator('input[placeholder="Fetch models or enter an ID"]').fill('claude-smoke')
    await validatePage.getByRole('button', { name: 'Test connection' }).click()
    await validatePage.getByRole('heading', { name: 'Validation passed' }).waitFor({ timeout: 5000 })

    const upstreamSummary = validatePage.locator('summary', { hasText: 'Upstream request / response' })
    await upstreamSummary.click()
    const beforeReveal = await validatePage.locator('main').innerText()
    assert.match(beforeReveal, /Authorization/)
    assert.match(beforeReveal, /Bearer ••••••••/)
    assert.match(beforeReveal, /x-api-key/)
    assert.match(beforeReveal, /••••••••/)
    assert.equal(beforeReveal.includes('super-secret-validate-key'), false, 'raw key stays masked')
    assert.equal(validateRequests.at(-1)?.surface, 'anthropic', 'selected surface was submitted')

    await validatePage.getByRole('button', { name: 'Reveal credentials' }).click()
    assert.equal(await validatePage.getByRole('button', { name: 'Hide credentials' }).isVisible(), true)
    const afterReveal = await validatePage.locator('main').innerText()
    assert.equal(afterReveal.includes('Bearer super-secret-validate-key'), true)
    await validatePage.screenshot({ path: path.join(screenshotDir, 'smoke-validate-masking.png') })
  })
  await validateContext.close()

  // -------------------------------------------------------- session expiry
  const expiredContext = await browser.newContext(mobile)
  await expiredContext.addInitScript(([key]) => {
    try { localStorage.setItem(key, 'expired-token') } catch { /* ignore */ }
  }, [REAL_TOKEN_KEY])
  const expiredPage = await expiredContext.newPage()
  watch(expiredPage, 'expired')
  await expiredPage.route('**/api/me', (route) => route.fulfill({
    status: 401,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'unauthorized', message: 'Invalid token' }),
  }))
  await expiredPage.route('https://auth.hasit.in/refresh/freellm', (route) => route.fulfill({
    status: 401,
    contentType: 'application/json',
    headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' },
    body: JSON.stringify({ error: 'No refresh token' }),
  }))
  await expiredPage.goto(`${origin}/usage`, { waitUntil: 'networkidle' })

  await check('an expired session preserves the current route and shows a Sign in again action', async () => {
    await expiredPage.getByText('Session expired — sign in again').first().waitFor({ timeout: 5000 })
    const bannerLink = expiredPage.locator('a', { hasText: 'Sign in again' }).first()
    assert.equal(await bannerLink.getAttribute('href'), '/login?next=%2Fusage')
    assert.equal(new URL(expiredPage.url()).pathname, '/usage')
  })
  await expiredContext.close()

  // ------------------------------------------ mid-chat refresh failure
  const midChatContext = await browser.newContext(mobile)
  await midChatContext.addInitScript(([key]) => {
    try { localStorage.setItem(key, 'smoke-token') } catch { /* ignore */ }
  }, [REAL_TOKEN_KEY])
  const midChatPage = await midChatContext.newPage()
  watch(midChatPage, 'mid-chat-expired')
  await midChatPage.route('**/api/chat', (route) => route.fulfill({
    status: 401,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'unauthorized', message: 'Sign in to continue.' }),
  }))
  await midChatPage.route('https://auth.hasit.in/refresh/freellm', (route) => route.fulfill({
    status: 401,
    contentType: 'application/json',
    headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' },
    body: JSON.stringify({ error: 'No refresh token' }),
  }))
  await midChatPage.goto(`${origin}/chat`, { waitUntil: 'networkidle' })
  await midChatPage.waitForSelector('#chat-input')
  await midChatPage.fill('#chat-input', 'hello')
  await midChatPage.getByRole('button', { name: 'Send' }).click()
  await check('a mid-chat 401 refresh failure offers Sign in again without leaving the route', async () => {
    await midChatPage.getByText('Session expired — sign in again to continue.').first().waitFor({ timeout: 5000 })
    const link = midChatPage.locator('a', { hasText: 'Sign in again' }).first()
    assert.equal(await link.getAttribute('href'), '/login?next=%2Fchat')
    assert.equal(new URL(midChatPage.url()).pathname, '/chat')
  })
  await midChatContext.close()
} finally {
  await browser.close()
  await new Promise((resolve) => server.close(resolve))
}

if (pageErrors.length > 0) {
  console.error('\nBrowser errors observed:')
  for (const error of pageErrors) console.error(` - ${error}`)
  failures.push(...pageErrors)
}

console.log(`\n${results.length - failures.length} passed, ${failures.length} failed`)
if (failures.length > 0) {
  console.error('\nFailures:')
  for (const failure of failures) console.error(` - ${failure}`)
  process.exit(1)
}
