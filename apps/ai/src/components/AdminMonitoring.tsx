import { useCallback, useEffect, useState } from 'react'
import { Card, LoadingState } from './ui'
import { api, ApiError } from '../lib/api'

type ProviderSummary = {
  provider_id: string
  attempts: number
  successes: number
  failures: number
  fallback_attempts: number
  avg_latency_ms: number
  p95_latency_ms: number
  last_attempt_at: number
  error_categories: string | null
}
type Monitoring = { providers: ProviderSummary[]; recentFailures: Array<{ provider_id: string; model_id: string; error_category: string; status_code: number | null; latency_ms: number; created_at: number }> }

export default function AdminMonitoring() {
  const [data, setData] = useState<Monitoring | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    setError('')
    return api.get<Monitoring>('/admin/provider-monitoring?hours=24').then(setData).catch((cause) => {
      setError(cause instanceof ApiError ? cause.message : 'Could not load provider monitoring.')
    })
  }, [])
  useEffect(() => { void load() }, [load])

  if (!data && !error) return <LoadingState label="Loading provider monitoring…" />
  if (error) return <p className="text-sm text-loss" role="alert">{error}</p>
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="text-lg font-semibold">Provider monitoring</h2><p className="mt-1 text-sm text-muted">Last 24 hours of bounded provider-attempt telemetry. No prompts or credentials are stored.</p></div>
        <button type="button" className="btn-secondary" onClick={() => void load()}>Refresh</button>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-left text-sm">
          <thead className="border-b border-line text-xs uppercase tracking-wide text-muted"><tr><th className="px-4 py-3">Provider</th><th className="px-4 py-3">Attempts</th><th className="px-4 py-3">Success</th><th className="px-4 py-3">Failures</th><th className="px-4 py-3">Fallback</th><th className="px-4 py-3">Avg / p95</th></tr></thead>
          <tbody>{data?.providers.map((provider) => <tr key={provider.provider_id} className="border-b border-line last:border-0"><td className="px-4 py-3 font-medium">{provider.provider_id}</td><td className="num px-4 py-3">{provider.attempts}</td><td className="num px-4 py-3 text-gain">{provider.successes}</td><td className="num px-4 py-3 text-loss">{provider.failures}</td><td className="num px-4 py-3">{provider.fallback_attempts}</td><td className="num px-4 py-3">{Math.round(provider.avg_latency_ms)} / {provider.p95_latency_ms} ms</td></tr>)}</tbody>
        </table>
      </Card>
      <Card className="p-4"><h3 className="text-sm font-semibold uppercase tracking-wide">Recent normalized failures</h3><div className="mt-3 flex flex-col gap-2 text-sm">{data?.recentFailures.length ? data.recentFailures.map((failure, index) => <div key={`${failure.created_at}-${index}`} className="flex flex-wrap justify-between gap-2 border-b border-line pb-2 last:border-0"><span>{failure.provider_id} / {failure.model_id}</span><span className="text-loss">{failure.error_category}{failure.status_code ? ` (${failure.status_code})` : ''}</span></div>) : <p className="text-muted">No failures in this window.</p>}</div></Card>
    </div>
  )
}
