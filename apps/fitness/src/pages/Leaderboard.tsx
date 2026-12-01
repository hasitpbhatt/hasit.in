import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { detectTimezone } from '../lib/timezone'
import { useLocale } from '../i18n'
import { Button, Card } from '../components/ui'
import type { LeaderboardEntry } from '../lib/types'

type LeaderboardResponse = {
  leaderboard: LeaderboardEntry[]
  optedIn: boolean
  weekStart: string
  weekEnd: string
  timezone: string
}

const MEDALS = ['🥇', '🥈', '🥉']

function formatDate(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })
}

export default function Leaderboard() {
  const { user, loading: authLoading } = useAuth()
  const { t } = useLocale()
  const [data, setData] = useState<LeaderboardResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)

  const load = async (showLoading = true) => {
    if (showLoading) setLoading(true)
    try {
      setData(await api.get<LeaderboardResponse>(`/fitness/leaderboard?tz=${encodeURIComponent(detectTimezone())}`))
      setError(false)
    } catch {
      setError(true)
    } finally {
      if (showLoading) setLoading(false)
    }
  }

  useEffect(() => {
    if (!authLoading && user?.id) void Promise.resolve().then(() => load())
  }, [user?.id, authLoading])

  const setVisibility = async (optIn: boolean) => {
    setSaving(true)
    try {
      await api.put('/fitness/leaderboard/visibility', { opt_in: optIn })
      setData((current) => current ? { ...current, optedIn: optIn } : current)
      await load(false)
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }

  if (!user && !authLoading) {
    return (
      <Card className="mx-auto max-w-md p-8 text-center">
        <p className="text-[13px] text-muted">{t('leaderboard.signInToSee')}</p>
        <Link to="/login" className="btn-primary mt-4">{t('common.signIn')}</Link>
      </Card>
    )
  }

  if (authLoading || loading) {
    return (
      <div className="flex flex-col gap-6" role="status" aria-label={t('ui.loadingLeaderboard')}>
        <div className="h-24 animate-pulse rounded-xl border border-line bg-surface" />
        <div className="h-72 animate-pulse rounded-xl border border-line bg-surface" />
      </div>
    )
  }

  if (error || !data) {
    return (
      <Card className="mx-auto max-w-md p-8 text-center">
        <p className="text-[13px] text-muted" role="alert">{t('ui.failedLeaderboard')}</p>
        <Button variant="secondary" className="mt-3" onClick={() => void load()}>{t('ui.tryAgain')}</Button>
      </Card>
    )
  }

  const ranked = data.leaderboard.filter((entry) => entry.workout_minutes > 0)
  const myIndex = ranked.findIndex((entry) => entry.is_current_user)
  const myEntry = myIndex >= 0 ? ranked[myIndex] : null
  const weekLabel = `${formatDate(data.weekStart)} – ${formatDate(data.weekEnd)}`

  return (
    <div className="flex flex-col gap-6">
      <Card className="p-4">
        <h2 className="text-[13px] font-semibold text-content">{t('leaderboard.shareTitle')}</h2>
        <p id="leaderboard-share-detail" className="mt-1 text-[12px] leading-relaxed text-muted">
          {t('leaderboard.shareBody')}
        </p>
        <label className="mt-3 flex min-h-11 items-center gap-3 text-[13px] font-medium text-content">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--accent)]"
            checked={data.optedIn}
            disabled={saving}
            aria-describedby="leaderboard-share-detail"
            onChange={(event) => void setVisibility(event.target.checked)}
          />
          {t('leaderboard.shareToggle')}
        </label>
      </Card>

      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[12px] uppercase tracking-wide text-muted">{t('leaderboard.yourRank')}</p>
            {myEntry ? (
              <p className="mt-1 flex items-baseline gap-2">
                <span className="num text-2xl font-semibold text-accent">#{myIndex + 1}</span>
                <span className="text-[13px] text-muted">
                  {t('leaderboard.minutesThisWeek', { count: myEntry.workout_minutes })}
                </span>
              </p>
            ) : (
              <p className="mt-1 text-[13px] text-muted">
                {data.optedIn ? t('leaderboard.logToRank') : t('leaderboard.privateStatus')}
              </p>
            )}
          </div>
          {!myEntry && (
            <Link to="/log" className="btn-secondary btn-sm">{t('leaderboard.logWorkout')}</Link>
          )}
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h1 className="text-lg font-semibold">{t('leaderboard.title')}</h1>
          <p className="text-[12px] text-muted">{weekLabel} · {t('leaderboard.workoutMinutes')}</p>
        </div>
        {ranked.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-3xl" aria-hidden="true">🏁</p>
            <p className="mt-2 text-[13px] text-muted">
              {t('leaderboard.empty')}
            </p>
            <Link to="/log" className="btn-primary mt-4">{t('leaderboard.logWorkout')}</Link>
          </div>
        ) : (
          <div className="flex flex-col divide-y divide-line px-3 pb-2">
            {ranked.slice(0, 20).map((entry, i) => (
                <div
                  key={entry.username}
                  className={`flex items-center justify-between gap-2 px-2 py-2.5 ${entry.is_current_user ? 'rounded-lg bg-accent/5' : ''}`}
                >
                  <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                    <span className="flex w-8 shrink-0 justify-center">
                      {i < 3 ? (
                        <span className="text-lg" aria-label={`Rank ${i + 1}`}>{MEDALS[i]}</span>
                      ) : (
                        <span className="num text-[13px] text-muted">#{i + 1}</span>
                      )}
                    </span>
                    <div className="flex min-w-0 items-center gap-2">
                      {entry.avatar_url ? (
                        <img src={entry.avatar_url} alt="" className="h-6 w-6 shrink-0 rounded-full" />
                      ) : (
                        <span aria-hidden="true" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] text-muted">
                          {(entry.username || '?').charAt(0).toUpperCase()}
                        </span>
                      )}
                      <span className="truncate text-[13px] font-medium text-content">
                        {entry.username}
                      </span>
                      {entry.is_current_user && (
                        <span className="shrink-0 rounded-full bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                          {t('leaderboard.you')}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="num shrink-0 text-[13px] text-muted">{entry.workout_minutes}m</span>
                </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}
