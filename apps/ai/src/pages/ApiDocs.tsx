import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError, normalizeCatalogModel, type CatalogModel } from '../lib/api'
import { useAuth } from '../lib/useAuth'
import { loginHref } from '../lib/login-redirect'
import { Button, Card, CardHeader, Input, Tabs, TabsList, TabsTrigger, TabsContent, useConfirm } from '../components/ui'

/** Base URL follows the deployment — prod, preview, or local emulator. */
const ORIGIN = typeof window !== 'undefined' ? window.location.origin : 'https://ai.hasit.in'
const BASE_URL = `${ORIGIN}/v1`

type SurfaceId = 'chat' | 'responses' | 'anthropic' | 'decisions'

type Surface = {
  id: SurfaceId
  label: string
  endpoint: string
  bestFor: string
  auth: string
  details: React.ReactNode
  recommended?: boolean
}

const SURFACES: Surface[] = [
  {
    id: 'chat',
    label: 'Chat Completions',
    endpoint: 'POST /v1/chat/completions',
    bestFor: 'Default choice: any OpenAI-compatible client or existing code.',
    auth: 'Authorization: Bearer fl_… or x-api-key: fl_… (Hasit JWT for first-party apps).',
    details: (
      <>
        OpenAI request/response. Accepts <code className="num">model</code>, <code className="num">messages</code>,{' '}
        <code className="num">max_tokens</code>, <code className="num">temperature</code>,{' '}
        <code className="num">top_p</code>, <code className="num">stream</code>,{' '}
        <code className="num">stream_options.include_usage</code>, <code className="num">tools</code>,{' '}
        <code className="num">tool_choice</code>, <code className="num">parallel_tool_calls</code>. Message
        roles are <code className="num">system</code>, <code className="num">developer</code> (normalized to{' '}
        <code className="num">system</code>), <code className="num">user</code>,{' '}
        <code className="num">assistant</code>, and <code className="num">tool</code> (with{' '}
        <code className="num">tool_call_id</code>). Caller-defined function tools work on models whose catalog
        entry includes <code className="num">tools</code>: the model returns{' '}
        <code className="num">tool_calls</code>, you execute them, and send the results back as{' '}
        <code className="num">role: &quot;tool&quot;</code> messages. The gateway never executes tools itself.
        Legacy <code className="num">functions</code>/<code className="num">function_call</code> are rejected
        with a 400. Requests draw from The Pool and are charged in credits.
      </>
    ),
    recommended: true,
  },
  {
    id: 'responses',
    label: 'Responses',
    endpoint: 'POST /v1/responses',
    bestFor: 'OpenAI SDK Responses-style clients sending plain text, JSON, or function tools.',
    auth: 'Bearer fl_… key or x-api-key.',
    details: (
      <>
        Non-streaming only. Accepts <code className="num">input</code>, <code className="num">instructions</code>,{' '}
        <code className="num">max_output_tokens</code>, <code className="num">temperature</code>,{' '}
        <code className="num">top_p</code> and <code className="num">text.format</code> (text, json_object, or a
        named json_schema). Input roles are <code className="num">system</code>,{' '}
        <code className="num">developer</code> (normalized to <code className="num">system</code>),{' '}
        <code className="num">user</code>, and <code className="num">assistant</code>. Function tools use the
        Responses shape (<code className="num">type: &quot;function&quot;</code>,{' '}
        <code className="num">name</code>, <code className="num">description</code>,{' '}
        <code className="num">parameters</code>), with <code className="num">tool_choice</code> and{' '}
        <code className="num">parallel_tool_calls</code>. Prior turns are sent as{' '}
        <code className="num">function_call</code> and <code className="num">function_call_output</code> input
        items; the reply carries <code className="num">function_call</code> output items. The caller executes
        tools. <code className="num">previous_response_id</code> and stored responses are rejected with a 400.
        Send an <code className="num">Idempotency-Key</code> to replay a response for 24h.
      </>
    ),
  },
  {
    id: 'anthropic',
    label: 'Anthropic Messages',
    endpoint: 'POST /v1/messages',
    bestFor: 'Claude SDKs and clients sending plain text, image, or tool-use messages.',
    auth: 'x-api-key: fl_… or Bearer.',
    details: (
      <>
        Anthropic Messages API shape: <code className="num">system</code>, text and image content blocks,{' '}
        <code className="num">max_tokens</code>, <code className="num">temperature</code>,{' '}
        <code className="num">top_p</code>, <code className="num">stream</code>. Custom tools use{' '}
        <code className="num">tools</code> with <code className="num">input_schema</code> and{' '}
        <code className="num">tool_choice</code> (<code className="num">auto</code>,{' '}
        <code className="num">any</code>, <code className="num">tool</code>,{' '}
        <code className="num">none</code>); prior turns use <code className="num">tool_use</code> blocks on
        assistant messages and <code className="num">tool_result</code> blocks on user messages. The caller
        executes tools. <code className="num">thinking</code>, <code className="num">top_k</code> and{' '}
        <code className="num">stop_sequences</code> are rejected with a 400. In streams,{' '}
        <code className="num">message_start</code> reports <code className="num">input_tokens: 0</code>; the
        final <code className="num">message_delta</code> carries the real usage. Tool use streams as{' '}
        <code className="num">tool_use</code> blocks with <code className="num">input_json_delta</code>{' '}
        deltas. Failures arrive as an SSE <code className="num">error</code> event. Errors use Anthropic&apos;s
        envelope.
      </>
    ),
  },
  {
    id: 'decisions',
    label: 'Decisions',
    endpoint: 'POST /v1/decisions',
    bestFor: 'One validated answer, without parsing prose.',
    auth: 'x-api-key: fl_… or Bearer.',
    details: (
      <>
        One validated decision per call. Send <code className="num">model</code> and{' '}
        <code className="num">input</code> plus either <code className="num">options</code> (the decision must
        be one of them) or a JSON <code className="num">schema</code>. Returns{' '}
        <code className="num">decision</code> with optional <code className="num">confidence</code>/
        <code className="num">reasoning</code>; in schema mode only the validated JSON value is returned as{' '}
        <code className="num">decision</code>. Invalid model output is a 422 with the raw text and the billing
        receipt. Schema validation supports <code className="num">type</code>, <code className="num">enum</code>,{' '}
        <code className="num">properties</code>, <code className="num">required</code>,{' '}
        <code className="num">additionalProperties: false</code>, <code className="num">items</code>,{' '}
        <code className="num">minimum</code>/<code className="num">maximum</code>,{' '}
        <code className="num">minLength</code>/<code className="num">maxLength</code>,{' '}
        <code className="num">minItems</code>/<code className="num">maxItems</code>; annotation keywords are
        accepted, anything else (including non-object subschemas) is rejected with a 400. Limits:{' '}
        <code className="num">input</code> 100,000 chars, 50 options (200 chars each),{' '}
        <code className="num">instructions</code> 4,000 chars, schema 20,000 chars,{' '}
        <code className="num">max_tokens</code>{' '}
        1–4096.
      </>
    ),
  },
]

/** The surface named by `#surface-<id>`, or null for any other hash. */
function surfaceFromHash(): SurfaceId | null {
  if (typeof window === 'undefined') return null
  const match = /^#surface-(\w+)$/.exec(window.location.hash)
  const id = match?.[1]
  return SURFACES.some((surface) => surface.id === id) ? id as SurfaceId : null
}

type ApiToken = {
  id: string
  label: string
  token_prefix: string
  last_used_at: number | null
  created_at: number
}

/** Copyable code block — the whole point of this page is that people paste this. */
function CodeBlock({ code, lang, label }: { code: string; lang?: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  return (
    <div className="relative">
      {label && <p className="mb-1 text-xs font-medium text-muted">{label}</p>}
      <pre className="num overflow-x-auto rounded-lg border border-line bg-surface-2 p-3 pr-20 text-xs leading-relaxed">
        <code className="break-words">{code}</code>
      </pre>
      <button
        className="absolute right-2 top-2 min-h-[44px] min-w-[44px] rounded-md border border-line bg-bg px-2 py-1 text-xs text-muted transition-colors hover:text-content"
        aria-label={label ? `Copy ${label}` : 'Copy code'}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(code)
            setCopied(true)
            setCopyFailed(false)
            window.setTimeout(() => setCopied(false), 1500)
          } catch {
            setCopyFailed(true)
          }
        }}
      >
        <span aria-live="polite">{copied ? 'copied' : copyFailed ? 'copy failed — select manually' : `Copy${lang ? ` ${lang} code` : ''}`}</span>
      </button>
    </div>
  )
}

function Section({ title, children, id }: { title: string; children: React.ReactNode; id?: string }) {
  return (
    <Card id={id}>
      <CardHeader title={title} />
      <div className="flex flex-col gap-3 p-4 text-sm leading-relaxed">{children}</div>
    </Card>
  )
}

export default function ApiDocs() {
  const { user, loading: authLoading } = useAuth()
  const { confirm, ConfirmModal } = useConfirm()
  const [tokens, setTokens] = useState<ApiToken[]>([])
  const [models, setModels] = useState<CatalogModel[]>([])
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading')
  const [newToken, setNewToken] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [surface, setSurface] = useState<SurfaceId>(() => surfaceFromHash() ?? 'chat')

  useEffect(() => {
    // Only a #surface-<id> hash selects a surface; anchors like #step-3-js
    // must leave the user's chosen tab alone.
    const sync = () => {
      const fromHash = surfaceFromHash()
      if (fromHash) setSurface(fromHash)
    }
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])

  function chooseSurface(next: SurfaceId) {
    setSurface(next)
    // Deep-linkable: other pages and READMEs can point at one surface.
    window.history.replaceState(null, '', `#surface-${next}`)
  }

  const loadTokens = useCallback(async () => {
    try {
      const data = await api.get<{ tokens: ApiToken[] }>('/tokens')
      setTokens(data.tokens)
    } catch {
      // Anonymous visitors simply see no token section.
    }
  }, [])

  useEffect(() => {
    if (!authLoading && user) {
      // oxlint-disable-next-line react/set-state-in-effect -- API token list load once the session resolves
      void loadTokens()
    }
  }, [authLoading, user, loadTokens])

  const loadCatalog = useCallback(() => {
    setCatalogState('loading')
    api
      .get<{ models: unknown }>('/models')
      .then((data) => {
        const catalog = Array.isArray(data?.models) ? data.models.map(normalizeCatalogModel) : []
        setModels(catalog)
        setCatalogState(catalog.length > 0 ? 'ready' : 'empty')
      })
      .catch(() => {
        setModels([])
        setCatalogState('error')
      })
  }, [])

  useEffect(() => {
    void loadCatalog()
  }, [loadCatalog])

  async function createToken(event: React.FormEvent) {
    event.preventDefault()
    if (!label.trim()) return
    setBusyAction('create')
    setBanner(null)
    setNewToken(null)
    try {
      const data = await api.post<{ token: string; record: ApiToken }>('/tokens', { label: label.trim() })
      setTokens((prev) => [data.record, ...prev])
      setNewToken(data.token)
      setBanner({ kind: 'ok', text: 'Key created — copy it now, it is stored hashed and never shown again.' })
      setLabel('')
    } catch (err) {
      setBanner({
        kind: 'err',
        text:
          err instanceof ApiError && err.code === 'verification_required'
            ? 'Your Google account email must be verified before creating API tokens. Sign in again with Google or refresh status on the Earn page.'
            : err instanceof ApiError
              ? err.message
              : 'Could not create a token.',
      })
    } finally {
      setBusyAction(null)
    }
  }

  function confirmRevoke(id: string, tokenLabel: string) {
    confirm({
      title: 'Revoke API key',
      message: `Revoke key "${tokenLabel}"? Scripts using it will break immediately. This cannot be undone.`,
      confirmText: 'Revoke key',
      onConfirm: () => { void revoke(id, tokenLabel) },
    })
  }

  async function revoke(id: string, tokenLabel: string) {
    setBusyAction(`revoke:${id}`)
    setBanner(null)
    try {
      await api.del<{ ok: boolean }>(`/tokens/${id}`)
      setTokens((prev) => prev.filter((t) => t.id !== id))
      setBanner({ kind: 'ok', text: `Key "${tokenLabel}" revoked.` })
    } catch {
      setBanner({ kind: 'err', text: 'Could not revoke that token.' })
    } finally {
      setBusyAction(null)
    }
  }

  if (authLoading) return <p className="py-12 text-center text-sm text-muted">Loading…</p>

  // Examples below use the first live model; replace with any slug from the list.
  const exampleSlug = models[0]?.slug ?? 'stepfun-5'
  const activeSurface = SURFACES.find((item) => item.id === surface) ?? SURFACES[0]

  const samples = {
    chat: {
      jsNote: (
        <>
          Any OpenAI-compatible client works. Install with <code className="num">npm install openai</code>, then
          point it at this deployment&apos;s gateway with your <code className="num">fl_…</code> key as the Bearer token:
        </>
      ),
      jsLabel: 'Run (Node 18+)',
      js: `import OpenAI from 'openai'

const client = new OpenAI({
  baseURL: '${BASE_URL}',
  apiKey: 'fl_…',   // from step 1, sent as Authorization: Bearer
})

const res = await client.chat.completions.create({
  model: '${exampleSlug}',                          // any slug below
  messages: [{ role: 'user', content: 'Explain large language models in one sentence.' }],
})
// streamed:
const stream = await client.chat.completions.create({
  model: '${exampleSlug}',
  messages: [{ role: 'user', content: 'stream it' }],
  stream: true,
  stream_options: { include_usage: true },     // get the token counts
})
for await (const chunk of stream) process.stdout.write(chunk.choices[0]?.delta?.content ?? '')`,
      pythonNote: <>Same gateway, official SDK <code className="num">pip install openai</code> (v1+):</>,
      python: `from openai import OpenAI

client = OpenAI(base_url='${BASE_URL}', api_key='fl_…')  # from step 1

res = client.chat.completions.create(
    model='${exampleSlug}',  # any slug below
    messages=[{'role': 'user', 'content': 'Explain large language models in one sentence.'}],
)
print(res.choices[0].message.content)

# streamed:
stream = client.chat.completions.create(
    model='${exampleSlug}',
    messages=[{'role': 'user', 'content': 'stream it'}],
    stream=True,
    stream_options={'include_usage': True},
)
for chunk in stream:
    if chunk.choices and chunk.choices[0].delta.content:
        print(chunk.choices[0].delta.content, end='')`,
      curl: [
        {
          label: 'One completion (model = slug above, key = Bearer token)',
          code: `curl -s ${BASE_URL}/chat/completions \\
  -H "Authorization: Bearer fl_…" \\
  -H 'Content-Type: application/json' \\
  -d '{
    "model": "${exampleSlug}",
    "messages": [{"role": "user", "content": "Explain your metering model."}],
    "temperature": 0.2
  }'`,
        },
        {
          label: 'Streamed',
          code: `curl -N ${BASE_URL}/chat/completions \\
  -H "Authorization: Bearer fl_…" \\
  -H 'Content-Type: application/json' \\
  -d '{
    "model": "${exampleSlug}",
    "messages": [{"role": "user", "content": "hi"}],
    "stream": true,
    "stream_options": {"include_usage": true}
  }'`,
        },
      ],
    },
    responses: {
      jsNote: (
        <>
          OpenAI&apos;s SDK exposes the Responses API too — install with <code className="num">npm install openai</code>,
          same key, no extra setup. This endpoint is non-streaming, so don&apos;t pass{' '}
          <code className="num">stream: true</code>.
        </>
      ),
      jsLabel: 'Run (Node 18+)',
      js: `import OpenAI from 'openai'

const client = new OpenAI({ baseURL: '${BASE_URL}', apiKey: 'fl_…' })

const res = await client.responses.create({
  model: '${exampleSlug}',
  instructions: 'Answer in one sentence.',
  input: 'Explain large language models.',
  max_output_tokens: 200,
})
console.log(res.output_text)

// Ask for JSON instead of prose:
const json = await client.responses.create({
  model: '${exampleSlug}',
  input: 'Classify this ticket: "my card was charged twice".',
  text: { format: { type: 'json_object' } },
})
console.log(JSON.parse(json.output_text))`,
      pythonNote: <>Same gateway, official SDK <code className="num">pip install openai</code> (v1+):</>,
      python: `from openai import OpenAI

client = OpenAI(base_url='${BASE_URL}', api_key='fl_…')

res = client.responses.create(
    model='${exampleSlug}',
    instructions='Answer in one sentence.',
    input='Explain large language models.',
    max_output_tokens=200,
)
print(res.output_text)`,
      curl: [
        {
          label: 'One response',
          code: `curl -s ${BASE_URL}/responses \\
  -H "Authorization: Bearer fl_…" \\
  -H 'Content-Type: application/json' \\
  -d '{
    "model": "${exampleSlug}",
    "instructions": "Answer in one sentence.",
    "input": "Explain your metering model.",
    "max_output_tokens": 200
  }'`,
        },
        {
          label: 'Replayable (24h) with an Idempotency-Key',
          code: `curl -s ${BASE_URL}/responses \\
  -H "Authorization: Bearer fl_…" \\
  -H 'Idempotency-Key: ticket-4821' \\
  -H 'Content-Type: application/json' \\
  -d '{
    "model": "${exampleSlug}",
    "input": "Classify this ticket: \\"my card was charged twice\\".",
    "text": {"format": {"type": "json_object"}}
  }'`,
        },
      ],
    },
    anthropic: {
      jsNote: (
        <>
          Install with <code className="num">npm install @anthropic-ai/sdk</code>, then point Anthropic&apos;s SDK at
          the gateway and pass your <code className="num">fl_…</code> key as <code className="num">apiKey</code> — the
          SDK sends it as <code className="num">x-api-key</code>, which this endpoint accepts.
        </>
      ),
      jsLabel: 'Run (Node 18+)',
      js: `import Anthropic from '@anthropic-ai/sdk'

const client = new Anthropic({
  baseURL: '${ORIGIN}',
  apiKey: 'fl_…',            // sent as x-api-key
})

const msg = await client.messages.create({
  model: '${exampleSlug}',   // any slug from the list
  max_tokens: 512,
  system: 'You are terse.',
  messages: [{ role: 'user', content: 'Explain large language models in one sentence.' }],
})
console.log(msg.content.map((block) => block.type === 'text' ? block.text : '').join(''))

// streamed — failures arrive as an error event, not a silent stop:
const stream = client.messages.stream({
  model: '${exampleSlug}',
  max_tokens: 512,
  messages: [{ role: 'user', content: 'stream it' }],
})
stream.on('text', (text) => process.stdout.write(text))
await stream.finalMessage()`,
      pythonNote: <>Same gateway, official SDK <code className="num">pip install anthropic</code>:</>,
      python: `from anthropic import Anthropic

client = Anthropic(base_url='${ORIGIN}', api_key='fl_…')  # sent as x-api-key

msg = client.messages.create(
    model='${exampleSlug}',
    max_tokens=512,
    system='You are terse.',
    messages=[{'role': 'user', 'content': 'Explain large language models in one sentence.'}],
)
print(''.join(block.text for block in msg.content if block.type == 'text'))`,
      curl: [
        {
          label: 'One message (x-api-key, anthropic-version)',
          code: `curl -s ${BASE_URL}/messages \\
  -H "x-api-key: fl_…" \\
  -H "anthropic-version: 2023-06-01" \\
  -H 'Content-Type: application/json' \\
  -d '{
    "model": "${exampleSlug}",
    "max_tokens": 512,
    "system": "You are terse.",
    "messages": [{"role": "user", "content": "Explain your metering model."}]
  }'`,
        },
        {
          label: 'Streamed (Anthropic SSE events)',
          code: `curl -N ${BASE_URL}/messages \\
  -H "x-api-key: fl_…" \\
  -H "anthropic-version: 2023-06-01" \\
  -H 'Content-Type: application/json' \\
  -d '{
    "model": "${exampleSlug}",
    "max_tokens": 512,
    "stream": true,
    "messages": [{"role": "user", "content": "hi"}]
  }'`,
        },
      ],
    },
    decisions: {
      jsNote: (
        <>
          No SDK needed — one POST, one validated answer. Use{' '}
          <code className="num">options</code> when the answer is a fixed set, or <code className="num">schema</code>{' '}
          for any JSON shape.
        </>
      ),
      jsLabel: 'Plain fetch (Node 18+)',
      js: `const res = await fetch('${BASE_URL}/decisions', {
  method: 'POST',
  headers: { 'x-api-key': 'fl_…', 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: '${exampleSlug}',
    input: 'The customer says the box arrived crushed. Route the ticket.',
    options: ['refund', 'replacement', 'escalate'],
  }),
})

if (res.status === 422) {
  const failure = await res.json()
  console.error('model answered off-contract:', failure.raw)  // billed; retry is a new request
  throw new Error(failure.error.message)
}

const { decision, confidence, reasoning, usage } = await res.json()
console.log(decision, confidence, reasoning, usage?.total_tokens)

// Or validate an arbitrary JSON shape:
const structured = await fetch('${BASE_URL}/decisions', {
  method: 'POST',
  headers: { 'x-api-key': 'fl_…', 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: '${exampleSlug}',
    input: 'Extract the fields from: "Ada, 36, Berlin".',
    schema: {
      type: 'object',
      properties: { name: { type: 'string' }, age: { type: 'integer', minimum: 0 } },
      required: ['name', 'age'],
      additionalProperties: false,
    },
  }),
})
console.log((await structured.json()).decision)`,
      pythonNote: <>No SDK needed — <code className="num">pip install requests</code> or plain stdlib:</>,
      python: `import requests

res = requests.post(
    '${BASE_URL}/decisions',
    headers={'x-api-key': 'fl_…'},
    json={
        'model': '${exampleSlug}',
        'input': 'The customer says the box arrived crushed. Route the ticket.',
        'options': ['refund', 'replacement', 'escalate'],
    },
    timeout=60,
)
res.raise_for_status()
print(res.json()['decision'])`,
      curl: [
        {
          label: 'Choose one of a fixed set',
          code: `curl -s ${BASE_URL}/decisions \\
  -H "x-api-key: fl_…" \\
  -H 'Content-Type: application/json' \\
  -d '{
    "model": "${exampleSlug}",
    "input": "The customer says the box arrived crushed. Route the ticket.",
    "options": ["refund", "replacement", "escalate"]
  }'`,
        },
        {
          label: 'Validate an arbitrary JSON shape',
          code: `curl -s ${BASE_URL}/decisions \\
  -H "x-api-key: fl_…" \\
  -H 'Content-Type: application/json' \\
  -d '{
    "model": "${exampleSlug}",
    "input": "Extract the fields from: \\"Ada, 36, Berlin\\".",
    "schema": {
      "type": "object",
      "properties": {"name": {"type": "string"}, "age": {"type": "integer", "minimum": 0}},
      "required": ["name", "age"],
      "additionalProperties": false
    }
  }'`,
        },
      ],
    },
  }[surface]

  const jsNote = samples.jsNote
  const jsLabel = samples.jsLabel
  const jsSample = samples.js

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Use the Pool from your code</h1>
        <p className="mt-1 text-sm text-muted">
          Hasit AI is an OpenAI-compatible gateway to community-funded models. Credits are 1:1 with
          tokens — earn them on <Link to="/earn" className="text-accent hover:underline">/earn</Link> (daily
          check-in, tasks, referrals) and spend them here.
        </p>
      </div>

      {banner && (
        <p role={banner.kind === 'err' ? 'alert' : 'status'} className={`break-all text-sm ${banner.kind === 'ok' ? 'text-gain' : 'text-loss'}`}>
          {banner.kind === 'ok' ? '✓ ' : '⚠ '}{banner.text}
        </p>
      )}

      {/* Page contents */}
      <nav className="p-4 rounded-lg border border-line bg-surface-2/50 text-xs">
        <p className="font-medium text-content mb-2">On this page</p>
        <ol className="list-decimal list-inside space-y-1 text-muted">
          <li><a href="#step-1-key" className="text-accent hover:underline">1 · Create an API key</a></li>
          <li><a href="#step-2-surface" className="text-accent hover:underline">2 · Pick a surface</a></li>
          <li><a href="#step-3-js" className="text-accent hover:underline">3 · Call it — JavaScript</a></li>
          <li><a href="#models" className="text-accent hover:underline">Model slugs</a></li>
          <li><a href="#step-4-python" className="text-accent hover:underline">4 · Call it — Python</a></li>
          <li><a href="#step-5-curl" className="text-accent hover:underline">5 · Call it — curl</a></li>
          <li><a href="#step-6-endpoints" className="text-accent hover:underline">6 · Endpoints reference</a></li>
          <li><a href="#step-7-billing" className="text-accent hover:underline">7 · Billing and errors</a></li>
        </ol>
      </nav>

      {/* Step 1 — a key */}
      {user ? (
        <Card id="step-1-key">
          <CardHeader title="1 · Create an API key" action={<span className="num text-xs text-muted">fl_… · Bearer</span>} />
          <div className="flex flex-col gap-4 p-4">
            <p className="text-sm text-muted">
              A key spends from your credit balance. It is shown once and stored hashed — losing it means
              creating a new one. {user.email_verified !== 1 ? (
                <>Your Google account&apos;s email is <strong>not verified yet</strong> — <Link to={loginHref('/developers')} className="text-accent hover:underline">sign in again with Google</Link> before creating keys.</>
              ) : (
                <>Your email is verified — you can create keys.</>
              )}
            </p>
            <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={createToken}>
              <label className="flex flex-1 flex-col gap-1.5">
                <span className="text-xs font-medium uppercase tracking-wide text-muted">Label — shown in the list below so you know which script uses it</span>
                <Input
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="laptop script"
                  maxLength={80}
                  required
                />
              </label>
              <Button type="submit" disabled={busyAction === 'create' || label.trim() === ''}>
                {busyAction === 'create' ? 'Creating…' : 'Create key'}
              </Button>
            </form>
            {newToken && (
              <div className="flex flex-col gap-2 rounded-lg border border-gain/40 bg-gain/5 p-3">
                <span className="text-xs text-gain">
                  Copy this key now — it is stored hashed and never shown again. Don't navigate away first.
                </span>
                <CodeBlock code={newToken} label="Your new API key" />
              </div>
            )}
            {tokens.length > 0 && (
              <div className="flex flex-col divide-y divide-line">
                {tokens.map((token) => (
                  <div key={token.id} className="flex flex-wrap items-center gap-3 py-2.5">
                    <span className="text-sm">{token.label}</span>
                    <code className="num text-xs text-muted" title="Key prefix (identifies the key — not usable as a key)">prefix {token.token_prefix}</code>
                    <span className="num text-xs text-muted">
                      last used {token.last_used_at ? new Date(token.last_used_at).toLocaleString() : 'never'}
                    </span>
                    <Link
                      to={`/usage?key=${encodeURIComponent(token.id)}`}
                      className="ml-auto inline-flex min-h-[44px] items-center text-xs text-accent hover:underline"
                      aria-label={`View usage for ${token.label}`}
                    >
                      Usage →
                    </Link>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busyAction !== null}
                      onClick={() => confirmRevoke(token.id, token.label)}
                    >
                      {busyAction === `revoke:${token.id}` ? 'Revoking…' : 'Revoke'}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      ) : (
        <Card className="p-6 text-center">
          <p className="text-sm text-muted">
            <Link to={loginHref('/developers')} className="text-accent hover:underline">Sign in</Link> to create an API key.
          </p>
        </Card>
      )}

      {/* Step 2 — choose a surface */}
      <Section id="step-2-surface" title="2 · pick a surface">
        <p className="text-muted">
          Four endpoints, one pool, one credit balance. Pick the one your client already speaks — they all
          authenticate with the same <code className="num">fl_…</code> key and bill the same way.
        </p>
        <Tabs value={surface} onValueChange={(next) => chooseSurface(next as SurfaceId)}>
          <TabsList className="grid grid-cols-2 gap-1 rounded-lg bg-surface-2 p-1 sm:grid-cols-4" aria-label="API surfaces">
            {SURFACES.map((item) => (
              <TabsTrigger key={item.id} value={item.id} className="text-xs py-2">
                {item.label}
                {item.recommended && <span className="ml-1 text-[10px] text-accent-fg/80">★</span>}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value={surface}>
            <div className="mt-2 flex flex-col gap-2 rounded-lg border border-line bg-surface-2/50 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <code className="num text-xs text-accent">{activeSurface.endpoint}</code>
            {activeSurface.recommended && (
              <span className="rounded bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-accent">
                start here
              </span>
            )}
          </div>
          <p className="text-xs text-muted">
            <strong className="text-content">Use when:</strong> {activeSurface.bestFor}{' '}
            <strong className="text-content">Auth:</strong> {activeSurface.auth}
          </p>
          <p className="text-sm leading-relaxed">{activeSurface.details}</p>
          <div>
            <Link
              to={`/validate#surface-${activeSurface.id}`}
              className="text-xs font-medium text-accent hover:underline"
            >
              Test this surface with your own endpoint →
            </Link>
          </div>
            </div>
          </TabsContent>
        </Tabs>
      </Section>

      {/* Step 3 — use it */}
      <Section id="step-3-js" title="3 · call it — JavaScript">
        <p className="text-muted">{jsNote}</p>
        <CodeBlock lang="js" label={jsLabel} code={jsSample} />
      </Section>

      <Section id="models" title="Model slugs — for the model field">
        {catalogState === 'loading' ? (
          <p className="text-muted" role="status">Loading the pool catalog…</p>
        ) : catalogState === 'error' ? (
          <p className="text-sm text-loss-text" role="alert">
            Could not load the pool catalog.
            <button type="button" className="ml-2 text-accent underline" onClick={() => void loadCatalog()}>
              Retry
            </button>
          </p>
        ) : models.length === 0 ? (
          <p className="text-muted">No models are available right now.</p>
        ) : (
          <div className="flex flex-col divide-y divide-line">
            {models.map((m) => (
              <div key={m.slug} className="flex flex-wrap items-center gap-2 py-2">
                <code className="num min-w-0 break-all text-xs text-accent">{m.slug}</code>
                <button
                  className="btn-secondary btn-sm"
                  aria-label={`Copy slug ${m.slug}`}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(m.slug)
                      setBanner({ kind: 'ok', text: `Copied ${m.slug} — paste it as the model field.` })
                    } catch {
                      setBanner({ kind: 'err', text: 'Copy blocked — long-press the slug to select it manually.' })
                    }
                  }}
                >
                  Copy
                </button>
                <span className="min-w-0 flex-1 truncate text-sm text-muted" title={m.label}>{m.label}</span>
                {m.capabilities.length > 0 && (
                  <span className="text-xs text-muted">{m.capabilities.join(', ')}</span>
                )}
                {m.context_window != null && (
                  <span className="num text-xs text-muted">{m.context_window.toLocaleString('en-US')} ctx</span>
                )}
                <span className="num text-xs text-muted">
                  flat {m.flat_rate_credits.toLocaleString('en-US')} cr
                </span>
                {m.access_tier !== 'free' && (
                  <span className="rounded bg-accent/10 px-1.5 py-0.5 text-xs font-medium text-accent">
                    🔒 {m.access_tier}
                  </span>
                )}
                <span className="num ml-auto text-xs text-muted">{m.status}</span>
              </div>
            ))}
          </div>
        )}
        <p className="text-muted">
          Locked slugs return <code className="num">403 upgrade_required</code> — no charge is made.
        </p>
      </Section>

      <Section id="step-4-python" title="4 · call it — Python">
        <p className="text-muted">{samples.pythonNote}</p>
        <CodeBlock lang="python" label={`${activeSurface.label} — Python`} code={samples.python} />
      </Section>

      <Section id="step-5-curl" title="5 · call it — curl">
        <CodeBlock
          lang="bash"
          label="List models"
          code={`curl -s ${BASE_URL}/models`}
        />
        {samples.curl.map((block) => (
          <CodeBlock key={block.label} lang="bash" label={block.label} code={block.code} />
        ))}
      </Section>

      {/* Reference */}
      <Section id="step-6-endpoints" title="6 · endpoints reference">
        <p className="text-muted">
          Four pooled endpoints under <code className="num">{BASE_URL}</code> — pick one in step 2 and the
          samples above switch with it. The native <code className="num">/api/*</code> surface lives at the same
          origin root (e.g. <code className="num">{typeof window !== 'undefined' ? window.location.origin : ''}/api/…</code>).
        </p>
        <div className="flex flex-col divide-y divide-line">
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2.5">
            <code className="num text-xs text-accent">POST /v1/chat/completions</code>
            <span className="text-sm">
              <strong className="text-content">Start here</strong> — OpenAI shape for any compatible client.
              Uses <code className="num">messages</code>, <code className="num">max_tokens</code>,{' '}
              <code className="num">temperature</code>, <code className="num">top_p</code>,{' '}
              <code className="num">stream</code>, <code className="num">stream_options.include_usage</code>.
              Auth: <code className="num">Authorization: Bearer fl_…</code>,{' '}
              <code className="num">x-api-key: fl_…</code>, or a first-party Hasit JWT. Errors: OpenAI envelope.
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2.5">
            <code className="num text-xs text-accent">POST /v1/responses</code>
            <span className="text-sm">
              Responses-style clients: <code className="num">input</code>,{' '}
              <code className="num">instructions</code>, <code className="num">max_output_tokens</code>,{' '}
              <code className="num">text.format</code>, <code className="num">tools</code>,{' '}
              <code className="num">tool_choice</code>. Non-streaming only. Function tools return{' '}
              <code className="num">function_call</code> output items; caller-executed outputs go back as{' '}
              <code className="num">function_call_output</code> input items. Stored responses are rejected.
              Send an <code className="num">Idempotency-Key</code> to replay for 24h. Auth:{' '}
              <code className="num">Authorization: Bearer fl_…</code> or <code className="num">x-api-key: fl_…</code>.
              Errors: OpenAI envelope.
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2.5">
            <code className="num text-xs text-accent">POST /v1/messages</code>
            <span className="text-sm">
              Claude SDKs and clients: <code className="num">system</code>, text and image content blocks,{' '}
              <code className="num">max_tokens</code>, <code className="num">stream</code>, and custom{' '}
              <code className="num">tools</code> (<code className="num">input_schema</code>,{' '}
              <code className="num">tool_choice</code>). Tool results go back as{' '}
              <code className="num">tool_result</code> blocks; the caller executes tools.{' '}
              <code className="num">thinking</code>, <code className="num">top_k</code> and{' '}
              <code className="num">stop_sequences</code> are rejected. Auth:{' '}
              <code className="num">x-api-key: fl_…</code> or Bearer. Errors: Anthropic envelope; stream
              failures arrive as an SSE <code className="num">error</code> event.
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2.5">
            <code className="num text-xs text-accent">POST /v1/decisions</code>
            <span className="text-sm">
              One validated decision per call: <code className="num">model</code>, <code className="num">input</code>{' '}
              and either <code className="num">options</code> or a JSON <code className="num">schema</code>.
              Returns <code className="num">decision</code> (plus <code className="num">confidence</code>/
              <code className="num">reasoning</code> in non-schema modes); invalid output is 422 with the raw
              text and billing receipt. Supported schema keywords: <code className="num">type</code>,{' '}
              <code className="num">enum</code>, <code className="num">properties</code>,{' '}
              <code className="num">required</code>, <code className="num">additionalProperties: false</code>,{' '}
              <code className="num">items</code>, numeric and length bounds; annotation keywords are accepted,
              everything else is rejected. Limits: input 100,000 chars, 50 options, instructions 4,000 chars,
              schema 20,000 chars, <code className="num">max_tokens</code> 1–4096. Errors: OpenAI envelope.
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2.5">
            <code className="num text-xs text-accent">GET /v1/models</code>
            <span className="text-sm">Model list in OpenAI shape. No auth.</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2.5">
            <code className="num text-xs text-accent">GET /api/models</code>
            <span className="text-sm">
              Richer catalog: status per model, flat rate, context window. No auth.
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2.5">
            <code className="num text-xs text-accent">POST /api/chat</code>
            <span className="text-sm">
              Native metering endpoint (<code className="num">{'Authorization: Bearer <Hasit access token>'}</code>,
              no cookie auth): explicit <code className="num">request_id</code>{' '}
              idempotency and <code className="num">usage</code>/<code className="num">settled</code> SSE events.
            </span>
          </div>
        </div>
      </Section>

      {/* Billing + errors */}
      <Section id="step-7-billing" title="7 · billing and errors">
        <p className="text-muted">
          Every pool completion is charged in credits equal to the tokens the provider reported. When a
          provider reports no usage, the model's flat rate applies (shown per model in{' '}
          <Link to="/models" className="text-accent hover:underline">/models</Link> and in the{' '}
          <code className="num">freellm.credits_charged</code> field of the completion response). A failed
          upstream call costs nothing.
        </p>
        <p className="text-muted">
          When you omit <code className="num">max_tokens</code> (or{' '}
          <code className="num">max_output_tokens</code> on Responses), Hasit reserves up to 4,096 output
          tokens, capped by the model&apos;s published maximum. That reserve is a preflight balance check,
          not the final charge: settlement uses the provider&apos;s reported usage. Set a larger explicit
          output limit only when you need it; the requested reserve must fit your spendable balance.
        </p>
        <div className="flex flex-col divide-y divide-line">
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2">
            <code className="num text-xs text-accent">400 invalid_messages</code>
            <span className="text-sm">Invalid role/content or unsupported options. The message names the offending index or field.</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2">
            <code className="num text-xs text-accent">401 unauthorized</code>
            <span className="text-sm">Missing or invalid credential. Send Authorization: Bearer fl_… or x-api-key: fl_….</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2">
            <code className="num text-xs text-accent">402 insufficient_credits</code>
            <span className="text-sm">Top up on <Link to="/earn" className="text-accent hover:underline">/earn</Link>.</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2">
            <code className="num text-xs text-accent">409 request_already_settled</code>
            <span className="text-sm">The request_id was already billed. Use a new request_id for a new request.</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2">
            <code className="num text-xs text-accent">413 payload_too_large</code>
            <span className="text-sm">The request body is too large for the gateway limit.</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2">
            <code className="num text-xs text-accent">429 rate_limited</code>
            <span className="text-sm">Slow down and retry after Retry-After seconds.</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2">
            <code className="num text-xs text-accent">403 upgrade_required</code>
            <span className="text-sm">Locked tier — no charge. Ask an admin for access.</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2">
            <code className="num text-xs text-accent">502 upstream_failed</code>
            <span className="text-sm">Provider error — no charge. Retry shortly.</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2">
            <code className="num text-xs text-accent">404 model_not_found</code>
            <span className="text-sm">Unknown slug — pick one from the model list above.</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2">
            <code className="num text-xs text-accent">422 invalid_decision</code>
            <span className="text-sm">
              Model output failed the decision contract — the completion was billed; the response carries{' '}
              <code className="num">raw</code> and the receipt.
            </span>
          </div>
        </div>
        <p className="text-muted">
          Rate limits: 60 requests/minute per user and 600 requests/minute global on Chat Completions.
          A 429 response includes <code className="num">Retry-After: 60</code>. API key creation is limited to
          5/hour; public validation is limited to 10/minute per IP. Stopped streams bill the flat rate;
          failed upstream calls are free.
        </p>
        <p className="text-muted">
          <code className="num">/v1/chat/completions</code>, <code className="num">/v1/responses</code> and{' '}
          <code className="num">/v1/decisions</code> report failures as OpenAI&apos;s{' '}
          <code className="num">{'{ error: { message, type, code } }'}</code> envelope;{' '}
          <code className="num">/v1/messages</code> uses Anthropic&apos;s{' '}
          <code className="num">{'{ type: "error", error: { type, message } }'}</code>. In Anthropic streams,{' '}
          <code className="num">message_start</code> reports <code className="num">input_tokens: 0</code>; the
          final <code className="num">message_delta</code> carries the real usage.
        </p>
      </Section>

      <p className="text-xs text-muted">
        The frontend is open source — see the <code className="num">functions/</code> directory for the metering
        and failover implementation.
      </p>
      {ConfirmModal}
    </div>
  )
}
