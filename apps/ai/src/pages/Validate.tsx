import { useState } from 'react'
import { Button, Card, Input } from '../components/ui'

type ValidationResult = {
  ok: boolean
  latencyMs: number
  status: number | null
  category: string
  message: string
  upstreamError?: string
}

function RawDebug({ data, label }: { data: unknown; label: string }) {
  const text = JSON.stringify(data, null, 2)
  return (
    <details className="group">
      <summary className="flex items-center gap-2 cursor-pointer list-none text-xs text-muted select-none">
        <span>{label}</span>
        <span className="ml-auto text-xs text-muted opacity-60">({text.length} chars)</span>
      </summary>
      <div className="relative mt-2">
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface-2 p-3 font-mono text-xs text-content select-all">{text}</pre>
        <Button
          variant="secondary"
          size="sm"
          className="absolute top-2 right-2"
          onClick={() => {
            void navigator.clipboard.writeText(text).catch(() => {})
          }}
          aria-label="Copy raw response"
        >
          Copy
        </Button>
      </div>
    </details>
  )
}

const DEFAULT_PROMPT = 'Reply with exactly: validation passed'

export default function Validate() {
  const [endpoint, setEndpoint] = useState('https://api.example.com/v1')
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [fetchingModels, setFetchingModels] = useState(false)
  const [modelMessage, setModelMessage] = useState('')
  const [modelUpstreamError, setModelUpstreamError] = useState('')
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT)
  const [result, setResult] = useState<ValidationResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function fetchModels() {
    setFetchingModels(true)
    setModelMessage('')
    setModelUpstreamError('')
    try {
      const response = await fetch('/api/validate/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        cache: 'no-store',
        body: JSON.stringify({ endpoint, apiKey }),
      })
      const body = await response.json() as { models?: unknown; message?: unknown; upstreamError?: unknown }
      if (!response.ok) throw new Error(typeof body.message === 'string' ? body.message : 'Could not fetch models.')
      const fetched = Array.isArray(body.models) ? body.models.filter((item): item is string => typeof item === 'string') : []
      setModels(fetched)
      setModelUpstreamError(typeof body.upstreamError === 'string' ? body.upstreamError : '')
      setModelMessage(typeof body.message === 'string' ? body.message : fetched.length ? `Loaded ${fetched.length} models.` : 'No models found. You can enter a model name manually.')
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
    try {
      const response = await fetch('/api/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        cache: 'no-store',
        body: JSON.stringify({ endpoint, apiKey, model, prompt }),
      })
      const body = await response.json().catch(() => null) as ValidationResult | { message?: string } | null
      if (!body || typeof body !== 'object') throw new Error('The validation service returned an invalid response.')
      if ('message' in body && typeof body.message === 'string' && !('category' in body)) {
        throw new Error(body.message)
      }
      setResult(body as ValidationResult)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Validation could not be completed.')
    } finally {
      setApiKey('')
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
      </header>

      <Card className="p-4 sm:p-6">
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            API base URL
            <Input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="https://api.example.com/v1" required autoComplete="url" />
            <span className="text-xs font-normal text-muted">Use the provider&apos;s public OpenAI-compatible base URL.</span>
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
          {modelUpstreamError && (
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Upstream error</p>
              <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface-2 p-3 font-mono text-xs text-content">{modelUpstreamError}</pre>
            </div>
          )}
          <p className="text-xs leading-relaxed text-muted">
          <strong>Before you continue:</strong> Fetch models sends your temporary key through Hasit to the endpoint above. Test connection sends the key and test prompt the same way. Hasit does not retain the key; the field is cleared after a test attempt (model discovery does not clear it). Only enter a key for an endpoint you trust.
          </p>
          {error && <p className="text-sm text-loss" role="alert">{error}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy || apiKey.length === 0}>{busy ? 'Checking…' : 'Test connection'}</Button>
            <button type="button" className="btn-secondary" onClick={() => { setResult(null); setError(''); setApiKey('') }}>Clear result</button>
          </div>
        </form>
      </Card>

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
          <RawDebug data={result} label="Raw validation result" />
        </Card>
      )}
    </div>
  )
}
