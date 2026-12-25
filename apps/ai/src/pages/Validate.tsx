import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Card, Input } from '../components/ui'

type DebugRequest = {
  method: string
  url: string
  headers: Record<string, string>
  body: string | null
}

type DebugResponse = {
  status: number
  statusText: string
  headers: Record<string, string>
  body: string
  truncated: boolean
}

type ExchangeDebug = {
  request: DebugRequest
  response: DebugResponse | null
  finalUrl?: string
  error?: { status: number | null; code: string; message: string }
}

type ValidationResult = {
  ok: boolean
  latencyMs: number
  status: number | null
  category: string
  message: string
  upstreamError?: string
  debug?: ExchangeDebug
}

type ModelListResult = {
  models: string[]
  status: number | null
  category: string
  message: string
  upstreamError?: string
  debug?: ExchangeDebug
}

type JsonResult = { ok: boolean; body: unknown; debug: ExchangeDebug }

/** POST JSON and keep the exact request/response, even when the body is not JSON. */
async function postJson(path: string, payload: unknown): Promise<JsonResult> {
  const requestBody = JSON.stringify(payload)
  const debug: ExchangeDebug = {
    request: {
      method: 'POST',
      url: path,
      headers: { 'Content-Type': 'application/json' },
      body: requestBody,
    },
    response: null,
  }
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      body: requestBody,
    })
    const raw = await response.text()
    const responseHeaders: Record<string, string> = {}
    response.headers.forEach((value, name) => {
      responseHeaders[name] = value
    })
    debug.response = {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
      body: raw,
      truncated: false,
    }
    let body: unknown = null
    try {
      body = JSON.parse(raw)
    } catch {
      // Keep the raw text in the debug panel; the caller reports the failure.
    }
    return { ok: response.ok, body, debug }
  } catch (cause) {
    debug.error = {
      status: null,
      code: 'network_error',
      message: cause instanceof Error ? cause.message : 'The request failed.',
    }
    return { ok: false, body: null, debug }
  }
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => {
        void navigator.clipboard.writeText(text)
          .then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
          .catch(() => setCopied(false))
      }}
      aria-label={copied ? 'Copied' : 'Copy'}
    >
      {copied ? 'Copied' : 'Copy'}
    </Button>
  )
}

const SENSITIVE_HEADER = /^(authorization|x-api-key)$/i

function HeaderList({ headers, revealSecrets }: { headers: Record<string, string>; revealSecrets: boolean }) {
  const entries = Object.entries(headers)
  if (entries.length === 0) return <p className="mt-1 text-xs text-muted">No headers.</p>
  return (
    <dl className="mt-1 grid gap-1 text-xs sm:grid-cols-[max-content_1fr]">
      {entries.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="font-mono text-muted">{name}</dt>
          <dd className="break-all font-mono">
            {!revealSecrets && SENSITIVE_HEADER.test(name)
              ? /^bearer\s/i.test(value) ? 'Bearer ••••••••' : '••••••••'
              : value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function RawBlock({ title, text }: { title: string; text: string }) {
  return (
    <div className="mt-2">
      <div className="flex items-center gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-muted">{title}</p>
        <span className="text-xs text-muted opacity-60">({text.length} chars)</span>
        <span className="ml-auto" />
        <CopyButton text={text} />
      </div>
      <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface-2 p-3 font-mono text-xs text-content select-all">{text}</pre>
    </div>
  )
}

function ExchangePanel({ debug, label, defaultOpen = false }: { debug: ExchangeDebug; label: string; defaultOpen?: boolean }) {
  const [revealSecrets, setRevealSecrets] = useState(false)
  const hasSensitiveHeader = Object.keys(debug.request.headers).some((name) => SENSITIVE_HEADER.test(name))
  return (
    <details className="group" open={defaultOpen || undefined}>
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 text-xs text-muted select-none">
        <span>{label}</span>
        <span className="ml-auto text-xs text-muted opacity-60">
          {debug.response ? `${debug.request.method} ${debug.response.status}` : debug.error?.code ?? 'no response'}
        </span>
      </summary>
      <div className="mt-3 flex flex-col gap-4 rounded-lg border border-line p-3">
        <section>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Request</p>
            {hasSensitiveHeader && (
              <button
                type="button"
                className="ml-auto text-xs text-accent hover:underline"
                onClick={() => setRevealSecrets((revealed) => !revealed)}
              >
                {revealSecrets ? 'Hide credentials' : 'Reveal credentials'}
              </button>
            )}
          </div>
          <p className="mt-1 break-all font-mono text-xs">{debug.request.method} {debug.request.url}</p>
          <HeaderList headers={debug.request.headers} revealSecrets={revealSecrets} />
          {debug.request.body !== null && <RawBlock title="Body" text={debug.request.body} />}
        </section>
        <section>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Response</p>
          {debug.response ? (
            <>
              <p className="mt-1 font-mono text-xs">{debug.response.status} {debug.response.statusText}</p>
              {debug.finalUrl && debug.finalUrl !== debug.request.url && (
                <p className="mt-1 break-all font-mono text-xs text-muted">final URL: {debug.finalUrl}</p>
              )}
              <HeaderList headers={debug.response.headers} revealSecrets={revealSecrets} />
              <RawBlock
                title={debug.response.truncated ? 'Body (truncated)' : 'Body'}
                text={debug.response.body || '(empty)'}
              />
            </>
          ) : (
            <p className="mt-1 text-xs text-loss">No response was received.</p>
          )}
          {debug.error && (
            <p className="mt-1 text-xs text-loss">
              {debug.error.code}
              {debug.error.status !== null ? ` (HTTP ${debug.error.status})` : ''}: {debug.error.message}
            </p>
          )}
        </section>
      </div>
    </details>
  )
}

const DEFAULT_PROMPT = 'Reply with exactly: validation passed'

type SurfaceId = 'chat' | 'responses' | 'anthropic' | 'decisions'

const SURFACES: Array<{ id: SurfaceId; label: string; note: string }> = [
  { id: 'chat', label: 'Chat Completions', note: 'POST /chat/completions — OpenAI chat shape.' },
  { id: 'responses', label: 'Responses', note: 'POST /responses — input and max_output_tokens.' },
  { id: 'anthropic', label: 'Anthropic Messages', note: 'POST /messages — x-api-key and anthropic-version.' },
  { id: 'decisions', label: 'Decisions', note: 'POST /decisions — validated decision output.' },
]

function surfaceFromHash(): SurfaceId {
  if (typeof window === 'undefined') return 'chat'
  const match = /^#surface-(\w+)$/.exec(window.location.hash)
  const id = match?.[1]
  return SURFACES.some((item) => item.id === id) ? id as SurfaceId : 'chat'
}

export default function Validate() {
  const [surface, setSurface] = useState<SurfaceId>(() => surfaceFromHash())
  const [endpoint, setEndpoint] = useState('https://api.example.com/v1')
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [fetchingModels, setFetchingModels] = useState(false)
  const [modelMessage, setModelMessage] = useState('')
  const [modelResult, setModelResult] = useState<ModelListResult | null>(null)
  const [modelExchange, setModelExchange] = useState<ExchangeDebug | null>(null)
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT)
  const [result, setResult] = useState<ValidationResult | null>(null)
  const [exchange, setExchange] = useState<ExchangeDebug | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const sync = () => setSurface(surfaceFromHash())
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])

  function chooseSurface(next: SurfaceId) {
    setSurface(next)
    window.history.replaceState(null, '', `#surface-${next}`)
  }

  async function fetchModels() {
    setFetchingModels(true)
    setModelMessage('')
    setModelResult(null)
    setModelExchange(null)
    try {
      const { ok, body, debug } = await postJson('/api/validate/models', { endpoint, apiKey })
      setModelExchange(debug)
      const parsed = (body ?? {}) as Partial<ModelListResult>
      if (!ok) throw new Error(typeof parsed.message === 'string' ? parsed.message : 'Could not fetch models.')
      if (body && typeof body === 'object' && 'debug' in body) setModelResult(body as ModelListResult)
      const fetched = Array.isArray(parsed.models) ? parsed.models.filter((item): item is string => typeof item === 'string') : []
      setModels(fetched)
      setModelMessage(typeof parsed.message === 'string' ? parsed.message : fetched.length ? `Loaded ${fetched.length} models.` : 'No models found. You can enter a model name manually.')
      if (fetched.length) setModel((current) => current && fetched.includes(current) ? current : fetched[0])
    } catch (cause) {
      setModels([])
      setModelMessage(cause instanceof Error ? cause.message : 'Could not fetch models. You can enter a model name manually.')
    } finally {
      setFetchingModels(false)
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setResult(null)
    setExchange(null)
    try {
      const { ok, body, debug } = await postJson('/api/validate', { endpoint, apiKey, model, prompt, surface })
      setExchange(debug)
      if (!body || typeof body !== 'object') {
        throw new Error(ok ? 'The validation service returned an invalid response.' : 'Validation could not be completed.')
      }
      const parsed = body as Partial<ValidationResult>
      if (!ok || (typeof parsed.message === 'string' && !('category' in parsed))) {
        throw new Error(typeof parsed.message === 'string' ? parsed.message : `Validation failed (HTTP ${debug.response?.status}).`)
      }
      setResult(body as ValidationResult)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Validation could not be completed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <header>
        <p className="text-sm font-medium uppercase tracking-wide text-accent">Public tool</p>
        <h1 className="mt-1 text-2xl font-semibold">Validate an LLM endpoint</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
          Test an OpenAI-compatible endpoint, API key, and model without signing in. Your key is used only for this request and is never saved by Hasit.
        </p>
        <div className="mt-2 flex flex-wrap gap-3 text-xs">
          <Link to="/developers" className="text-accent hover:underline">API docs</Link>
          <Link to="/models" className="text-accent hover:underline">Model catalog</Link>
        </div>
      </header>

      <Card className="p-4 sm:p-6">
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <fieldset>
            <legend className="text-sm font-medium">Surface to test</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2" role="group" aria-label="Surface to test">
              {SURFACES.map((item) => (
                <label
                  key={item.id}
                  className={`flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${surface === item.id ? 'border-accent bg-accent/5' : 'border-line'}`}
                >
                  <input
                    type="radio"
                    name="surface"
                    value={item.id}
                    checked={surface === item.id}
                    onChange={() => chooseSurface(item.id)}
                    className="mt-1"
                  />
                  <span>
                    <span className="block font-medium">{item.label}</span>
                    <span className="block text-xs text-muted">{item.note}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            API base URL
            <Input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="https://api.example.com/v1" required autoComplete="url" />
            <span className="flex flex-wrap items-center gap-2 text-xs font-normal text-muted">
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => setEndpoint(`${window.location.origin}/v1`)}
              >
                Use Hasit AI
              </button>
              Use the provider&apos;s public OpenAI-compatible base URL.
            </span>
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            API key
            <Input type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="Your temporary provider key" required autoComplete="off" />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Model ID
              <Input list="validate-model-options" value={model} onChange={(event) => setModel(event.target.value)} placeholder="Fetch models or enter an ID" required />
              <datalist id="validate-model-options">{models.map((item) => <option key={item} value={item} />)}</datalist>
              <span className="text-xs font-normal text-muted">Fetch a model list, or enter an ID manually.</span>
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Test prompt
              <Input value={prompt} onChange={(event) => setPrompt(event.target.value)} required />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="secondary" onClick={() => void fetchModels()} disabled={fetchingModels || busy || !apiKey || !endpoint.trim()}>{fetchingModels ? 'Fetching models…' : 'Fetch models'}</Button>
            {modelMessage && <p className="text-xs text-muted" role="status">{modelMessage}</p>}
          </div>
          {modelResult?.debug && (
            <ExchangePanel debug={modelResult.debug} label="Models upstream request / response" defaultOpen={modelResult.models.length === 0} />
          )}
          {!modelResult?.debug && modelExchange && (
            <ExchangePanel debug={modelExchange} label="Models API request / response" defaultOpen />
          )}
          <p className="text-xs leading-relaxed text-muted">
          <strong>Before you continue:</strong> Fetch models sends your temporary key through Hasit to the endpoint above. Test connection sends the key and test prompt the same way. Hasit does not retain the key; it stays in this form for retries and is cleared when you clear the result. Debug headers mask credentials until you choose to reveal them. Only enter a key for an endpoint you trust.
          </p>
          {error && <p className="text-sm text-loss" role="alert">{error}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy || apiKey.length === 0}>{busy ? 'Checking…' : 'Test connection'}</Button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setResult(null)
                setExchange(null)
                setError('')
                setApiKey('')
                setModels([])
                setModelMessage('')
                setModelResult(null)
                setModelExchange(null)
              }}
            >
              Clear result
            </button>
          </div>
        </form>
      </Card>

      {!result && exchange && (
        <Card className="p-4 sm:p-6" aria-live="polite">
          <h2 className="text-lg font-semibold">Validate API request failed</h2>
          <ExchangePanel debug={exchange} label="API request / response" defaultOpen />
        </Card>
      )}

      {result && (
        <Card className="p-4 sm:p-6" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{result.ok ? 'Validation passed' : 'Validation needs attention'}</h2>
            <span className={result.ok ? 'rounded-full bg-gain/10 px-2.5 py-1 text-xs font-medium text-gain' : 'rounded-full bg-loss/10 px-2.5 py-1 text-xs font-medium text-loss'}>
              {result.ok ? 'Success' : result.category.replaceAll('_', ' ')}
            </span>
          </div>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-muted">HTTP status</dt><dd className="num mt-1">{result.status ?? '—'}</dd></div>
            <div><dt className="text-muted">Latency</dt><dd className="num mt-1">{result.latencyMs} ms</dd></div>
            <div><dt className="text-muted">Credential storage</dt><dd className="mt-1 text-gain">Not stored</dd></div>
          </dl>
          <p className="mt-4 text-sm leading-relaxed text-muted">{result.message}</p>
          {result.upstreamError && (
            <div className="mt-4">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Upstream error</p>
              <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface-2 p-3 font-mono text-xs text-content">{result.upstreamError}</pre>
            </div>
          )}
          {result.debug && (
            <div className="mt-4">
              <ExchangePanel debug={result.debug} label="Upstream request / response" defaultOpen={!result.ok} />
            </div>
          )}
          <details className="mt-4 group">
            <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 text-xs text-muted select-none">
              <span>Raw validation result (JSON)</span>
            </summary>
            <RawBlock title="JSON" text={JSON.stringify(result, null, 2)} />
          </details>
        </Card>
      )}
    </div>
  )
}
