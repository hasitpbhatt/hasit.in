import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, getQueueLength, subscribeToQueueChanges } from '../lib/api'
import { useAuth } from '../lib/auth'
import { detectTimezone } from '../lib/timezone'
import { Button, Card } from '../components/ui'
import { Icon } from '../components/icons'
import { useLocale } from '../i18n'
import { MacroBars } from '../components/nutrition/MacroBars'
import { MacroTargetsModal } from '../components/nutrition/MacroTargetsModal'
import { HabitTracker } from '../components/habits/HabitTracker'
import { UnifiedAIBudgetBar } from '../components/ai/UnifiedAIBudgetBar'
import type {
  Badge,
  FitnessGoal,
  FitnessLog,
  FitnessProfile,
  MacroTargets,
  MacroTotals,
  Streak,
} from '../lib/types'

function DashboardSkeleton() {
  const { t } = useLocale()
  return (
    <div className="flex flex-col gap-6" role="status" aria-label={t('dash.loading')}>
      <div className="h-48 animate-pulse rounded-xl border border-line bg-surface" />
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-24 animate-pulse rounded-xl border border-line bg-surface" />
        ))}
      </div>
      <div className="h-48 animate-pulse rounded-xl border border-line bg-surface" />
    </div>
  )
}

export default function Dashboard() {
  const { user, loading } = useAuth()
  const { t, locale } = useLocale()
  const [logs, setLogs] = useState<FitnessLog[] | null>(null)
  const [streak, setStreak] = useState<Streak | null>(null)
  const [badges, setBadges] = useState<Badge[] | null>(null)
  const [profile, setProfile] = useState<FitnessProfile | null>(null)
  const [goals, setGoals] = useState<FitnessGoal[]>([])
  const [todayDate, setTodayDate] = useState<string | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [targets, setTargets] = useState<MacroTargets | null>(null)
  const [targetsOpen, setTargetsOpen] = useState(false)
  const [offlineQueueLength, setOfflineQueueLength] = useState(0)

  const loadData = useCallback(async () => {
    if (!user) return
    const detected = detectTimezone()
    try {
      const [logsData, streakData, badgeData, profileData, goalData] = await Promise.all([
        api.get<{ logs: FitnessLog[]; date: string; timezone: string; targets: MacroTargets }>(
          `/fitness/log/today?tz=${encodeURIComponent(detected)}`,
        ),
        api.get<{ streaks: Streak | null }>('/fitness/streaks'),
        api.get<{ badges: Badge[] }>('/fitness/badges'),
        api.get<FitnessProfile>(`/fitness/profile?tz=${encodeURIComponent(detected)}`),
        api.get<{ goals: FitnessGoal[] }>(`/fitness/goals?tz=${encodeURIComponent(detected)}`),
      ])
      setLogs(logsData.logs)
      setTodayDate(logsData.date)
      setTargets(logsData.targets)
      setStreak(streakData.streaks ?? null)
      setBadges(badgeData.badges)
      setProfile(profileData)
      setGoals(goalData.goals)
      setLoadError(false)
    } catch {
      setLoadError(true)
    }
  }, [user])

  useEffect(() => {
    if (user && !loading) {
      void Promise.resolve().then(loadData)
    }
  }, [user, loading, loadData])

  // Subscribe to offline queue changes
  useEffect(() => {
    const unsubscribe = subscribeToQueueChanges(() => {
      setOfflineQueueLength(getQueueLength())
    })
    setOfflineQueueLength(getQueueLength())
    return unsubscribe
  }, [])

  if (loading) return <DashboardSkeleton />
  if (!user) {
    return (
      <Card className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-lg font-semibold">{t('dash.title')}</h1>
        <p className="mt-2 text-[13px] text-muted">{t('dash.signIn')}</p>
        <div className="mt-4 flex justify-center gap-3">
          <Link to="/login"><Button>Sign in with Google</Button></Link>
        </div>
      </Card>
    )
  }

  const currentStreak = streak?.current_streak ?? 0
  const longestStreak = streak?.longest_streak ?? 0
  const todayLogs = logs ?? []
  const loggedToday = todayLogs.length > 0
  const atRisk = currentStreak > 0 && !loggedToday
  const unlockedCount = badges?.length ?? 0
  const today = todayDate
    ? new Date(`${todayDate}T12:00:00Z`).toLocaleDateString(locale === 'hi' ? 'hi-IN' : locale === 'gu' ? 'gu-IN' : 'en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
      })
    : ''
  const macroTotals = todayLogs.reduce<MacroTotals>(
    (sum, log) => {
      if (log.type !== 'nutrition') return sum
      return {
        calories: sum.calories + (log.calories ?? 0),
        protein_g: sum.protein_g + (log.protein_g ?? 0),
        carbs_g: sum.carbs_g + (log.carbs_g ?? 0),
        fat_g: sum.fat_g + (log.fat_g ?? 0),
      }
    },
    { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
  )

  return (
    <div className="flex flex-col gap-6">
      {offlineQueueLength > 0 && (
        <div className="flex items-center justify-between gap-2 px-4 py-2 rounded-lg border border-warn/30 bg-warn/5 text-warn text-[12px]">
          <span>Syncing {offlineQueueLength} change{offlineQueueLength > 1 ? 's' : ''}…</span>
          <span className="animate-pulse" aria-hidden="true">⟳</span>
        </div>
      )}
      <section className={`${atRisk ? 'hero-glow-warn' : 'hero-glow'} overflow-hidden rounded-xl border border-line p-5 sm:p-6`}>
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-[12px] uppercase tracking-wide text-muted">{today}</p>
            <h1 className="mt-1 text-xl font-semibold">
              {atRisk
                ? t('dash.streakAtRisk')
                : loggedToday
                  ? t('dash.niceWork', { name: user.username })
                  : t('dash.readyWhen')}
            </h1>
            <p className="mt-1 max-w-md text-[13px] text-muted">
              {atRisk
                ? t('dash.streakAtRiskBody', { count: currentStreak })
                : loggedToday
                  ? t('dash.niceWorkBody')
                  : t('dash.readyWhenBody')}
            </p>

            <div
              className={`mt-4 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[12px] ${
                loggedToday
                  ? 'border-gain/30 bg-gain/10 text-gain'
                  : 'border-line bg-surface-2 text-muted'
              }`}
            >
              <span aria-hidden="true">{loggedToday ? '✓' : '○'}</span>
              {t('dash.dailyQuest')}
            </div>

            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
              <Link
                to="/log"
                className="block w-full sm:w-auto"
              >
                <Button size="lg" className="w-full sm:w-auto">
                  <Icon name="plus-circle" size={18} />
                  {t('dash.logActivity')}
                </Button>
              </Link>
              <Link
                to="/achievements"
                className="tap flex items-center justify-center text-[13px] text-muted transition-colors hover:text-content sm:justify-start"
              >
                {t('dash.viewBadges')}
                <Icon name="chevron-right" size={15} />
              </Link>
            </div>
          </div>

          <div className="flex items-center gap-4 sm:flex-col sm:gap-1">
            <div
              className={`flex h-28 w-28 flex-col items-center justify-center rounded-full border ${
                atRisk
                  ? 'border-warn/40 bg-warn/5'
                  : currentStreak > 0
                    ? 'border-accent/40 bg-accent/5'
                    : 'border-line bg-surface-2'
              }`}
            >
              <span className="text-3xl" aria-hidden="true">🔥</span>
              <span className="num text-2xl font-bold leading-tight">{currentStreak}</span>
              <span className="text-[10px] uppercase tracking-wide text-muted">{t('dash.dayStreak')}</span>
            </div>
            <p className="text-[11px] text-muted">{t('dash.longest', { count: longestStreak })}</p>
          </div>
        </div>
      </section>

      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-loss/30 bg-loss/5 px-4 py-3"
        >
          <p className="text-[13px] text-loss">{t('dash.loadError')}</p>
          <Button variant="secondary" size="sm" onClick={() => void loadData()}>
            {t('ui.tryAgain')}
          </Button>
        </div>
      )}

      <UnifiedAIBudgetBar />

      <MacroBars totals={macroTotals} targets={targets} onEditTargets={() => setTargetsOpen(true)} />

      <HabitTracker onChanged={() => void loadData()} />

      {targetsOpen && (
        <MacroTargetsModal
          targets={targets}
          onClose={() => setTargetsOpen(false)}
          onSaved={(saved) => {
            setTargets(saved)
          }}
        />
      )}
    </div>
  )
}
