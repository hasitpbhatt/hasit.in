import { useId } from 'react'

export type HpActivityEvent = {
  id: string
  type: 'trx_claim' | 'fitness_reward' | 'adjustment' | 'conversion'
  status: 'submitted' | 'applied' | 'pending' | 'completed'
  created_at: number
  completed_at: number | null
  hp_amount: number
  ai_credits?: number
  reward_units?: number
  payout_id?: string
  payout_confirmation?: 'not_tracked'
}

type Props = {
  events: HpActivityEvent[]
  loading?: boolean
  error?: string
}

function number(value: number): string {
  return Number.isFinite(value) ? Math.trunc(value).toLocaleString('en-US') : '0'
}

function date(value: number): string {
  return Number.isFinite(value) ? new Date(value).toLocaleString() : 'Date unavailable'
}

function eventCopy(event: HpActivityEvent): { title: string; amount: string; status: string; note?: string } {
  if (event.type === 'trx_claim') {
    return {
      title: 'TRX claim · HP earned',
      amount: `+${number(event.hp_amount)} HP`,
      status: 'Payout submitted',
      note: event.payout_confirmation === 'not_tracked'
        ? 'Provider confirmation not tracked'
        : undefined,
    }
  }
  if (event.type === 'conversion') {
    return {
      title: 'HP converted to AI credits',
      amount: `−${number(event.hp_amount)} HP → +${number(event.ai_credits ?? 0)} AI credits`,
      status: event.status === 'completed' ? 'Completed' : 'Pending',
      note: event.status === 'pending' ? 'No AI credits have been granted yet' : undefined,
    }
  }
  return {
    title: event.type === 'fitness_reward' ? 'Fitness reward · HP earned' : 'HP adjustment',
    amount: `${event.hp_amount >= 0 ? '+' : ''}${number(event.hp_amount)} HP`,
    status: 'Applied',
  }
}

/** Presentational receipt timeline; data comes from the public HP activity API. */
export default function HpActivity({ events, loading = false, error = '' }: Props) {
  const titleId = useId()
  return (
    <section className="card hp-activity p-4" aria-labelledby={titleId}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-accent">Receipts</p>
          <h2 className="mt-1 text-lg font-semibold" id={titleId}>HP activity</h2>
        </div>
        <p className="text-xs text-muted">Local wallet history</p>
      </div>

      {loading && <p role="status" className="mt-3 text-sm text-muted">Loading HP activity…</p>}
      {error && <p role="alert" className="mt-3 text-sm text-loss">{error}</p>}
      {!loading && !error && events.length === 0 && (
        <p className="mt-3 text-sm text-muted">No HP activity yet. Your next TRX claim will appear here.</p>
      )}
      {!loading && !error && events.length > 0 && (
        <ol className="mt-3 flex flex-col gap-3" aria-live="polite">
          {events.map((event) => {
            const copy = eventCopy(event)
            return (
              <li key={event.id} className="rounded-lg border border-line bg-surface-2 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-content">{copy.title}</p>
                    <p className="mt-1 text-sm text-gain">{copy.amount}</p>
                  </div>
                  <span className="rounded-full bg-surface px-2 py-1 text-xs text-muted">{copy.status}</span>
                </div>
                {copy.note && <p className="mt-2 text-xs text-warn">{copy.note}</p>}
                <time className="mt-2 block text-xs text-muted" dateTime={new Date(event.created_at).toISOString()}>
                  {date(event.created_at)}
                </time>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
