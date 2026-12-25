import { useEffect, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { api } from "../lib/api"
import { useAuth } from "../lib/useAuth"
import { loginHref } from "../lib/login-redirect"
import { Card, CardHeader, Credits } from "../components/ui"

type UsageKeyRow = {
  token_id: string | null
  key_label: string | null
  token_prefix: string | null
  messages: number
  credits: number
  tokens: number | null
  input_tokens: number | null
  output_tokens: number | null
  flat_rate_messages: number
}

type UsageSurfaceRow = {
  surface: string
  messages: number
  credits: number
  tokens: number | null
  input_tokens: number | null
  output_tokens: number | null
  flat_rate_messages: number
}

type Usage = {
  totals: { credits_spent: number; messages: number; tokens_reported: number }
  balance: { global: number; scoped: number; total: number }
  filters: { token_id: string | null; surface: string | null }
  per_model: {
    model: string
    messages: number
    credits: number
    tokens: number | null
    input_tokens: number | null
    output_tokens: number | null
    flat_rate_messages: number
  }[]
  per_key: UsageKeyRow[]
  per_surface: UsageSurfaceRow[]
  daily: { day: string; credits: number; messages: number }[]
  burn: { avg_daily: number; days_remaining: number | null; window_days: number }
  recent: {
    request_id: string
    model: string
    provider: string
    source: string
    status: string
    input_tokens: number | null
    output_tokens: number | null
    total_tokens: number | null
    credits_charged: number
    latency_ms: number | null
    created_at: number
    key_mode: string
    token_id: string | null
    key_label: string | null
    token_prefix: string | null
    surface: string
  }[]
}

type TokenOption = { id: string; label: string; token_prefix: string }

const SURFACE_LABELS: Record<string, string> = {
  chat: "Chat",
  responses: "Responses",
  anthropic: "Anthropic Messages",
  decisions: "Decisions",
  unknown: "Unknown (legacy)",
}

const SURFACE_OPTIONS = [
  { id: "chat", label: "Chat / Chat Completions" },
  { id: "responses", label: "Responses" },
  { id: "anthropic", label: "Anthropic Messages" },
  { id: "decisions", label: "Decisions" },
]

function usageQuery(keyFilter: string, surfaceFilter: string): string {
  const params = new URLSearchParams()
  if (keyFilter === "none") params.set("token_id", "none")
  else if (keyFilter) params.set("token_id", keyFilter)
  if (surfaceFilter) params.set("surface", surfaceFilter)
  const query = params.toString()
  return query ? `?${query}` : ""
}

function surfaceLabel(surface: string): string {
  return SURFACE_LABELS[surface] ?? surface
}

export default function Usage() {
  const { user, accessToken, loading } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const keyFilter = searchParams.get("key") ?? ""
  const surfaceFilter = searchParams.get("surface") ?? ""
  const [usage, setUsage] = useState<Usage | null>(null)
  const [tokens, setTokens] = useState<TokenOption[]>([])
  const [error, setError] = useState("")
  const [exporting, setExporting] = useState<"csv" | "json" | null>(null)
  const [exportError, setExportError] = useState("")

  function updateFilter(name: "key" | "surface", value: string) {
    const next = new URLSearchParams(searchParams)
    if (value) next.set(name, value)
    else next.delete(name)
    setError("")
    setSearchParams(next, { replace: true })
  }

  async function exportUsage(format: "csv" | "json", days: number) {
    if (!accessToken) {
      setExportError("Sign in to export usage.")
      return
    }
    setExporting(format)
    setExportError("")
    try {
      const response = await fetch(`/api/usage/export?format=${format}&days=${days}${usageQuery(keyFilter, surfaceFilter)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        credentials: "same-origin",
      })
      if (!response.ok) {
        throw new Error(response.status === 401 ? "Your session expired. Sign in again to export." : "Could not export usage.")
      }
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `hasit-ai-usage-${new Date().toISOString().split("T")[0]}.${format}`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Could not export usage.")
    } finally {
      setExporting(null)
    }
  }

  useEffect(() => {
    if (!user) return
    let cancelled = false
    api
      .get<Usage>(`/usage${usageQuery(keyFilter, surfaceFilter)}`)
      .then((data) => {
        if (cancelled) return
        setUsage(data)
        setError("")
      })
      .catch(() => {
        if (cancelled) return
        setError("Could not load usage.")
      })
    return () => { cancelled = true }
  }, [user, keyFilter, surfaceFilter])

  useEffect(() => {
    if (!user) return
    let cancelled = false
    api
      .get<{ tokens: TokenOption[] }>("/tokens")
      .then((data) => {
        if (!cancelled) setTokens(data.tokens)
      })
      .catch(() => {
        // The per-key breakdown still carries labels when the token list fails.
      })
    return () => { cancelled = true }
  }, [user])

  if (loading) return <p className="py-12 text-center text-sm text-muted">Loading…</p>
  if (!user) {
    return (
      <Card className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-lg font-semibold">Usage</h1>
        <p className="mt-2 text-sm text-muted">Sign in to see your credit spend.</p>
        <Link to={loginHref('/usage')} className="btn-primary mt-4 inline-block">Sign in</Link>
      </Card>
    )
  }
  if (error) {
    return (
      <div className="mx-auto max-w-md py-12 text-center">
        <p className="text-sm text-loss" role="alert">{error}</p>
        <button
          onClick={() => {
            setError("")
            api
              .get<Usage>(`/usage${usageQuery(keyFilter, surfaceFilter)}`)
              .then(setUsage)
              .catch(() => setError("Could not load usage."))
          }}
          className="btn-secondary mt-4"
        >
          Retry
        </button>
      </div>
    )
  }
  if (!usage) return <p className="py-12 text-center text-sm text-muted">Loading…</p>

  const maxDaily = Math.max(1, ...usage.daily.map((d) => d.credits))

  const keyOptions = (() => {
    const options = new Map<string, TokenOption>()
    for (const token of tokens) {
      options.set(token.id, { id: token.id, label: token.label, token_prefix: token.token_prefix })
    }
    for (const row of usage.per_key) {
      if (row.token_id && !options.has(row.token_id)) {
        options.set(row.token_id, {
          id: row.token_id,
          label: row.key_label ?? "Deleted key",
          token_prefix: row.token_prefix ?? "",
        })
      }
    }
    if (keyFilter && keyFilter !== "none" && !options.has(keyFilter)) {
      options.set(keyFilter, { id: keyFilter, label: "Selected key", token_prefix: "" })
    }
    return Array.from(options.values())
  })()

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Usage</h1>
          <p className="mt-1 text-sm text-muted">
            Every request metered from provider-reported token counts — or the model&apos;s flat rate when
            usage is unreported. Failed requests are never charged; stopped streams bill the flat rate.
            The balance in the header shows Global credits only; total spendable below includes Global + Scoped grants.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void exportUsage("csv", 365)}
            disabled={exporting !== null}
            className="btn-secondary btn-sm"
            title="Download all usage as CSV"
          >
            {exporting === 'csv' ? 'Exporting…' : 'Export CSV'}
          </button>
          <button
            type="button"
            onClick={() => void exportUsage("json", 365)}
            disabled={exporting !== null}
            className="btn-secondary btn-sm"
            title="Download all usage as JSON"
          >
            {exporting === 'json' ? 'Exporting…' : 'Export JSON'}
          </button>
        </div>
      </div>

      {exportError && (
        <p role="alert" className="text-sm text-loss">{exportError}</p>
      )}

      {/* Filters */}
      <Card className="p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex flex-1 flex-col gap-1.5 text-xs font-medium uppercase tracking-wide text-muted">
            API key
            <select
              className="input"
              value={keyFilter}
              onChange={(event) => updateFilter("key", event.target.value)}
              aria-label="Filter usage by API key"
            >
              <option value="">All keys</option>
              <option value="none">Web / session (no API key)</option>
              {keyOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}{option.token_prefix ? ` · ${option.token_prefix}` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-1 flex-col gap-1.5 text-xs font-medium uppercase tracking-wide text-muted">
            Surface
            <select
              className="input"
              value={surfaceFilter}
              onChange={(event) => updateFilter("surface", event.target.value)}
              aria-label="Filter usage by surface"
            >
              <option value="">All surfaces</option>
              {SURFACE_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
          </label>
          {(keyFilter || surfaceFilter) && (
            <button
              type="button"
              onClick={() => {
                setError("")
                setSearchParams({}, { replace: true })
              }}
              className="btn-secondary btn-sm"
            >
              Clear filters
            </button>
          )}
        </div>
        {(keyFilter || surfaceFilter) && (
          <p className="mt-3 text-xs text-muted" role="status">
            Showing {keyFilter
              ? keyFilter === "none"
                ? "web / session requests"
                : keyOptions.find((option) => option.id === keyFilter)?.label ?? keyFilter
              : "all keys"}
            {" · "}
            {surfaceFilter ? surfaceLabel(surfaceFilter) : "all surfaces"}.
          </p>
        )}
      </Card>

      {/* Summary */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted">Spent</p>
          <p className="num mt-1 text-xl font-semibold">
            <Credits value={usage.totals.credits_spent} />
          </p>
          <p className="text-xs text-muted">{keyFilter || surfaceFilter ? "matching requests" : "credits lifetime"}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted">Spendable balance</p>
          <p className="num mt-1 text-xl font-semibold">
            <Credits value={usage.balance.total} />
          </p>
          <p className="text-xs text-muted">
            Global <Credits value={usage.balance.global} /> · Scoped <Credits value={usage.balance.scoped} />
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted">Messages</p>
          <p className="num mt-1 text-xl font-semibold">{usage.totals.messages.toLocaleString("en-US")}</p>
          <p className="text-xs text-muted">pool requests</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted">Tokens</p>
          <p className="num mt-1 text-xl font-semibold">
            <Credits value={usage.totals.tokens_reported} />
          </p>
          <p className="text-xs text-muted">reported by providers</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted">Burn rate</p>
          <p className="num mt-1 text-xl font-semibold">
            <Credits value={usage.burn.avg_daily} />
            <span className="text-sm text-muted">/day</span>
          </p>
          <p className="text-xs text-muted">
            {usage.burn.days_remaining != null
              ? `~${usage.burn.days_remaining} days of balance left · `
              : ''}
            averaged over the last {usage.burn.window_days} calendar days
          </p>
        </Card>
      </div>

      {/* Daily bars */}
      {usage.daily.length > 0 && (
        <Card>
          <CardHeader title="Last 14 days" />
          <div className="flex items-end gap-1 p-4" role="img" aria-label={`Daily credit spend, max ${maxDaily.toLocaleString("en-US")} credits in a day`}>
            {usage.daily.map((day) => (
              <div key={day.day} className="flex flex-1 flex-col items-center gap-1">
                <div
                  className={`w-full rounded-t ${day.credits === 0 ? "bg-line" : "bg-accent/70"}`}
                  style={{ height: `${Math.max(2, (day.credits / maxDaily) * 80)}px` }}
                  title={`${day.day}: ${day.credits.toLocaleString("en-US")} cr · ${day.messages} msgs`}
                />
                <span className="num text-2xs text-muted">{day.day.slice(5)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Per key */}
      {usage.per_key.length > 0 && (
        <Card>
          <CardHeader title="By key" />
          <div className="flex flex-col divide-y divide-line">
            {usage.per_key.map((row) => (
              <div key={row.token_id ?? "none"} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="text-sm font-medium">
                  {row.token_id ? (row.key_label ?? "Deleted key") : "Web / session"}
                </span>
                {row.token_prefix && (
                  <code className="num text-2xs text-muted">{row.token_prefix}</code>
                )}
                <span className="num text-xs text-muted">{row.messages} msgs</span>
                {row.tokens != null && (
                  <span className="num text-xs text-muted">{row.tokens.toLocaleString("en-US")} tokens</span>
                )}
                <span className="num ml-auto text-sm">
                  <Credits value={row.credits} /> cr
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Per surface */}
      {usage.per_surface.length > 0 && (
        <Card>
          <CardHeader title="By surface" />
          <div className="flex flex-col divide-y divide-line">
            {usage.per_surface.map((row) => (
              <div key={row.surface} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="text-sm font-medium">{surfaceLabel(row.surface)}</span>
                <span className="num text-xs text-muted">{row.messages} msgs</span>
                {row.tokens != null && (
                  <span className="num text-xs text-muted">{row.tokens.toLocaleString("en-US")} tokens</span>
                )}
                <span className="num ml-auto text-sm">
                  <Credits value={row.credits} /> cr
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Per model */}
      {usage.per_model.length > 0 && (
        <Card>
          <CardHeader title="By model" />
          <div className="flex flex-col divide-y divide-line">
            {usage.per_model.map((row) => (
              <div key={row.model} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="text-sm font-medium">{row.model}</span>
                <span className="num text-xs text-muted">{row.messages} msgs</span>
                {row.tokens != null ? (
                  <span className="num text-xs text-muted">
                    <span className="sr-only">input </span>{row.input_tokens?.toLocaleString("en-US") ?? "—"}
                    <span aria-hidden="true"> in · </span><span className="sr-only">output </span>{row.output_tokens?.toLocaleString("en-US") ?? "—"} out
                  </span>
                ) : (
                  <span className="num text-xs text-muted">tokens unreported</span>
                )}
                {row.flat_rate_messages > 0 && (
                  <span className="text-xs text-muted" title="Requests billed at the model's flat rate because the provider reported no token usage">
                    {row.flat_rate_messages} flat-rate ({row.flat_rate_messages === row.messages ? "all" : "some"})
                  </span>
                )}
                <span className="num ml-auto text-sm">
                  <Credits value={row.credits} /> cr
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Recent requests */}
      <Card>
        <CardHeader title="Recent requests" />
        <p className="px-4 pt-3 text-xs text-muted">Latest 25 requests, newest first.</p>
        {usage.recent.length === 0 && <p className="p-4 text-sm text-muted">No pool requests yet.</p>}
        <div className="flex flex-col divide-y divide-line">
          {usage.recent.map((event) => (
            <div key={event.request_id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <span className="text-sm">{event.model}</span>
              <span
                className="rounded bg-surface-2 px-1.5 py-0.5 text-2xs text-muted"
                title={`Surface: ${surfaceLabel(event.surface)}`}
              >
                {surfaceLabel(event.surface)}
              </span>
              <span className="text-2xs text-muted">
                {event.token_id ? (event.key_label ?? "Deleted key") : "Web / session"}
              </span>
              <span className="num text-2xs text-muted" title={`Provider: ${event.provider}`}>
                {event.provider} · {new Date(event.created_at).toLocaleString()}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-xs ${
                  event.status === "completed"
                    ? "bg-gain/10 text-gain"
                    : event.status === "aborted"
                      ? "bg-warn/10 text-warn"
                      : "bg-loss/10 text-loss"
                }`}
              >
                {event.status}
              </span>
              {event.total_tokens != null ? (
                <span className="num text-xs text-muted">
                  <span className="sr-only">input </span>{event.input_tokens?.toLocaleString("en-US") ?? "—"}
                  <span aria-hidden="true">→</span><span className="sr-only"> output </span>{event.output_tokens?.toLocaleString("en-US") ?? "—"} tokens
                </span>
              ) : (
                <span className="text-xs text-muted">flat rate (usage unreported)</span>
              )}
              {event.latency_ms != null && <span className="num text-xs text-muted" title="Request latency">{event.latency_ms}ms</span>}
              <code className="num text-2xs text-muted" title={`Request ID: ${event.request_id}`}>
                {event.request_id.slice(0, 8)}…
              </code>
              <span className="num ml-auto text-sm" title={event.status}>
                {event.credits_charged > 0
                  ? `${event.credits_charged.toLocaleString("en-US")} cr`
                  : event.status === "failed"
                    ? "no charge (failed)"
                    : "free"}
              </span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}
