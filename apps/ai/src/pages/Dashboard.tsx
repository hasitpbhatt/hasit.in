import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { useAuth } from '../lib/useAuth'
import { Button, Card, CardHeader, AdSlot } from '../components/ui'
import { formatDelta } from '../lib/format'
import { loginHref } from '../lib/login-redirect'

type LedgerEntry = { delta: number; reason: string; meta: Record<string, unknown> | null; created_at: number }

type EarnState = {
  verified: boolean
  checkin: { checked_in_today: boolean; streak: number; today_reward: number }
  referral: { code: string; pending: number; qualified: number; total_earned: number }
}

const REASON_LABELS: Record<string, string> = {
  daily_checkin: 'Daily check-in',
  referral_reward: 'Referral reward',
  task_reward: 'Task reward',
  key_contribution: 'Key contribution',
  key_upkeep: 'Key upkeep',
  admin_grant: 'Admin grant',
  chat_spend: 'Pool chat',
  promo_code: 'Promo code',
  game_reward: 'Arcade game',
  weekly_quest: 'Weekly quest',
  badge_reward: 'Badge reward',
  seasonal_event: 'Seasonal event',
  streak_freeze_used: 'Streak freeze used',
  promo_expiry: 'Promo expired',
  grant_expiry: 'Grant expired',
  refund: 'Refund',
}

export default function Dashboard() {
  const { user, loading, refresh } = useAuth()
  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null)
  const [earn, setEarn] = useState<EarnState | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [actionError, setActionError] = useState('')
  const [checkingIn, setCheckingIn] = useState(false)

  const loadData = useCallback(async () => {
    if (!user) return
    try {
      const [ledgerData, earnData] = await Promise.all([
        api.get<{ entries: LedgerEntry[] }>('/ledger'),
        api.get<EarnState>('/earn'),
      ])
      setLedger(ledgerData.entries)
      setEarn(earnData)
      setLoadError(false)
    } catch {
      // if the session died mid-load the shell redirects to sign-in
      setLoadError(true)
    }
  }, [user])

  // Load data on user change - only run once when user changes
  useEffect(() => {
    if (user && !loading) {
      // oxlint-disable-next-line react/set-state-in-effect -- dashboard data load when the session resolves
      void loadData()
    }
  }, [user, loading, loadData])

  if (loading) return <p className="py-12 text-center text-sm text-muted" role="status">Loading…</p>
  if (!user) {
    return (
      <Card className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-lg font-semibold">Dashboard</h1>
        <p className="mt-2 text-sm text-muted">Sign in to see your balance and activity.</p>
        <div className="mt-4 flex justify-center gap-3">
          <Link to={loginHref('/dashboard')} className="btn-primary">Sign in with Google</Link>
        </div>
      </Card>
    )
  }
  if (loadError && ledger === null) {
    return (
      <Card className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-lg font-semibold">Dashboard</h1>
        <p className="mt-2 text-sm text-muted">Could not load your activity. Check your connection and try again.</p>
        <div className="mt-4 flex justify-center gap-3">
          <Button onClick={() => void loadData()}>Retry</Button>
        </div>
      </Card>
    )
  }

  const hasCheckedIn = earn?.checkin.checked_in_today ?? false
  const hasBalance = user.balance_credits > 0
  const checklist = [
    { done: earn?.verified ?? false, label: 'Google-verified email', detail: 'Required to earn', to: '/earn' },
    { done: hasCheckedIn, label: 'Check in today', detail: 'Up to +50,000 cr', to: '/earn#today-section' },
    { done: hasBalance, label: 'Earn your first credits', detail: 'Check-in, tasks, referrals', to: '/earn#arcade-section' },
    { done: (earn?.referral.qualified ?? 0) > 0, label: 'Invite a friend', detail: 'Up to +500,000 cr across milestones', to: '/earn#referral-section' },
  ]
  const completed = checklist.filter((item) => {
    if (typeof item.done === 'boolean') return item.done
    if (typeof item.done === 'number') return Boolean(item.done)
    return false
  }).length

   async function checkIn() {
     setCheckingIn(true)
     setActionError('')
     try {
       await api.post('/checkin')
       await Promise.all([loadData(), refresh()])
     } catch (err) {
       setActionError(err instanceof Error ? err.message : 'Could not check in. Try again.')
     } finally {
       setCheckingIn(false)
     }
   }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="sr-only">Dashboard</h1>
      {actionError && <p role="alert" className="text-sm text-loss-text">{actionError}</p>}
      {/* Quick actions */}
      <div className="flex flex-wrap gap-2">
        <Link to="/chat" className="btn-primary btn-sm">Start chat</Link>
        <Link to="/earn#arcade-section" className="btn-secondary btn-sm">Earn more credits</Link>
        <Link to="/models" className="btn-ghost btn-sm">Browse models</Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {/* Balance */}
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted">Balance</p>
          <p className="num mt-1 text-2xl font-semibold">{user.balance_credits.toLocaleString('en-US')}</p>
          <p className="text-xs text-muted">credits · 1 credit = 1 token on any model</p>
          <Link to="/usage" className="mt-2 inline-block text-sm text-accent hover:underline">Usage →</Link>
        </Card>

        {/* Streak */}
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted">Streak</p>
          <p className="num mt-1 text-2xl font-semibold">
            <span aria-hidden="true">🔥</span> {earn ? earn.checkin.streak : '—'}
            <span className="sr-only"> day streak{earn && earn.checkin.streak !== 1 ? 's' : ''}</span>
          </p>
          <p className="text-xs text-muted">days checked in</p>
          {hasCheckedIn ? (
            <p className="mt-2 text-sm text-muted">Checked in today <span aria-hidden="true">✓</span></p>
          ) : earn && !earn.verified ? (
            <>
              <Button className="mt-2" variant="secondary" disabled onClick={() => void checkIn()}>
                Check in
              </Button>
              <p className="mt-1 text-xs text-muted">
                Your Google account&apos;s email must be verified first —{' '}
                <Link to={loginHref('/dashboard')} className="text-accent hover:underline">sign in again with Google →</Link>
                {' '}or refresh status on the{' '}
                <Link to="/earn" className="text-accent hover:underline">Earn page</Link>.
              </p>
            </>
          ) : (
            <Button className="mt-2" variant="secondary" disabled={checkingIn} onClick={() => void checkIn()}>
              {checkingIn ? 'Checking in…' : `Check in +${(earn?.checkin.today_reward ?? 50_000).toLocaleString('en-US')}`}
            </Button>
          )}
        </Card>

        {/* Referrals */}
        <Card className="p-4">
          <p className="text-xs uppercase tracking-wide text-muted">Referrals</p>
          <p className="num mt-1 text-2xl font-semibold">
            {(earn?.referral.total_earned ?? 0).toLocaleString('en-US')}
            <span className="text-sm text-muted"> cr earned</span>
          </p>
          <p className="num text-xs text-muted">
            {earn?.referral.qualified ?? 0} paid · {earn?.referral.pending ?? 0} pending
          </p>
          <Link to="/earn#referral-section" className="mt-2 inline-block text-sm text-accent hover:underline">Invite →</Link>
        </Card>
      </div>

      {/* Ad slot - Top of dashboard (auto-ads mode) */}
            <div className="py-4" aria-label="Advertisement">
                    <AdSlot format="horizontal" className="mx-auto max-w-4xl" />
            </div>

            {/* First-run checklist — teaches the model through action */}
      <Card>
        <CardHeader title="Getting started" action={<span className="num text-xs text-muted">{completed}/4</span>} />
        <div className="flex flex-col divide-y divide-line">
          {checklist.map((item) => (
            <div key={item.label} className="flex items-center gap-3 px-4 py-3">
              <span className={item.done ? 'text-gain' : 'text-muted'} aria-hidden="true">{item.done ? '✅' : '○'}</span>
              <span className="sr-only">{item.done ? 'Done' : 'Not started'}: </span>
              <div className="flex flex-col">
                <span className="text-sm font-medium">{item.label}</span>
                <span className="text-xs text-muted">{item.detail}</span>
              </div>
              {!item.done && (
                <Link to={item.to} className="ml-auto btn-secondary btn-sm min-w-[64px] px-3 py-1.5 text-xs font-medium rounded-md border border-line bg-surface hover:bg-surface-2 text-content transition-colors" aria-label={`${item.label} — open ${item.label.toLowerCase()} page`}>
                  Go
                </Link>
              )}
            </div>
          ))}
        </div>
      </Card>

            {/* Ad slot - Before recent activity (auto-ads mode) */}
            <div className="py-4" aria-label="Advertisement">
                          <AdSlot format="rectangle" className="mx-auto max-w-4xl" />
            </div>

      {/* Recent activity */}
      <Card>
        <CardHeader title="Recent activity" action={<Link to="/usage" className="text-sm text-accent hover:underline">All usage →</Link>} />
        {ledger === null && <p className="p-4 text-sm text-muted" role="status">Loading…</p>}
        {ledger?.length === 0 && <p className="p-4 text-sm text-muted">Nothing yet — check in to get started.</p>}
        <div className="flex flex-col divide-y divide-line">
          {ledger?.slice(0, 8).map((entry, index) => (
            <div key={index} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
              <span className={`num w-24 shrink-0 text-right text-sm ${entry.delta > 0 ? 'text-gain' : entry.delta < 0 ? 'text-loss' : 'text-content'}`} aria-label={entry.delta > 0 ? `+${entry.delta} earned` : `${entry.delta} spent`}>
                {formatDelta(entry.delta)}
              </span>
              <span className="min-w-0 truncate text-sm">{REASON_LABELS[entry.reason] ?? 'Other activity'}</span>
              {typeof entry.meta?.model === 'string' && (
                <span className="min-w-0 max-w-full truncate text-xs text-muted">{entry.meta.model}</span>
              )}
              <span className="num ml-auto shrink-0 text-xs text-muted" title={new Date(entry.created_at).toLocaleString()}>{relativeTime(entry.created_at)}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}

function relativeTime(timestamp: number): string {
  const seconds = Math.floor((Date.now() - timestamp) / 1000)
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}
