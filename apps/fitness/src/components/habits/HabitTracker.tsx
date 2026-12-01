import { useCallback, useEffect, useState } from 'react'
import { ApiError, api, getQueueLength, subscribeToQueueChanges } from '../../lib/api'
import { detectTimezone } from '../../lib/timezone'
import { Card } from '../ui'
import { useLocale } from '../../i18n'
import type { TranslationKey } from '../../i18n/en'
import type { HabitDay, HabitKey, HabitTargets, HabitsResponse } from '../../lib/types'

type QuickHabit = Exclude<HabitKey, 'sleep'>

type Row = {
  key: Exclude<keyof HabitDay, 'date'>
  targetKey: keyof HabitTargets
  labelKey: TranslationKey
  unit: string
  color: string
  quick: { habit: QuickHabit; amount: number; label: string }[]
}

const ROWS: Row[] = [
  {
    key: 'water_ml',
    targetKey: 'water_ml',
    labelKey: 'habit.water',
    unit: 'ml',
    color: 'bg-accent',
    quick: [
      { habit: 'water', amount: 250, label: '+250' },
      { habit: 'water', amount: 500, label: '+500' },
    ],
  },
  {
    key: 'protein_g',
    targetKey: 'protein_g',
    labelKey: 'habit.protein',
    unit: 'g',
    color: 'bg-gain',
    quick: [
      { habit: 'protein', amount: 20, label: '+20' },
      { habit: 'protein', amount: 30, label: '+30' },
    ],
  },
  {
    key: 'sleep_hours',
    targetKey: 'sleep_hours',
    labelKey: 'habit.sleep',
    unit: 'h',
    color: 'bg-warn',
    quick: [],
  },
  {
    key: 'stretch_min',
    targetKey: 'stretch_min',
    labelKey: 'habit.stretch',
    unit: 'min',
    color: 'bg-loss',
    quick: [{ habit: 'stretch', amount: 10, label: '+10' }],
  },
]

function formatValue(value: number, unit: string) {
  if (unit === 'h') return `${Number(value.toFixed(1))}h`
  if (unit === 'min') return `${Math.round(value)} min`
  return `${Math.round(value).toLocaleString('en-US')}${unit === 'g' ? 'g' : ' ml'}`
}

function fetchHabits() {
  const timezone = detectTimezone()
  return api.get<HabitsResponse>(`/fitness/habits?tz=${encodeURIComponent(timezone)}`)
}

export function HabitTracker({ onChanged }: { onChanged: () => void }) {
  const { t } = useLocale()
  const [data, setData] = useState<HabitsResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [offlineQueueLength, setOfflineQueueLength] = useState(0)
  const [pendingHabits, setPendingHabits] = useState<Set<string>>(new Set())

  const load = useCallback(async () => {
    try {
      setData(await fetchHabits())
      setError(null)
    } catch {
      setError(t('habit.loadError'))
    }
  }, [t])

  useEffect(() => {
    let active = true
    fetchHabits()
      .then((result) => {
        if (!active) return
        setData(result)
        setError(null)
      })
      .catch(() => {
        if (active) setError(t('habit.loadError'))
      })
    return () => {
      active = false
    }
  }, [t])

  // Subscribe to offline queue changes
  useEffect(() => {
    const unsubscribe = subscribeToQueueChanges(() => {
      setOfflineQueueLength(getQueueLength())
    })
    setOfflineQueueLength(getQueueLength())
    return unsubscribe
  }, [])

  const add = async (habit: QuickHabit, amount: number) => {
    const key = `${habit}:${amount}`
    const habitKey = habit as keyof HabitDay
    const targetKey = (habit === 'water' ? 'water_ml' : habit === 'protein' ? 'protein_g' : habit === 'stretch' ? 'stretch_min' : 'sleep_hours') as keyof HabitTargets
    
    // Optimistically update the today's value
    setPendingHabits((prev) => new Set(prev).add(key))
    setBusy(key)
    setError(null)
    
    if (data) {
      setData((prev) => {
        if (!prev) return prev
        const newDays = [...prev.days]
        const todayIndex = newDays.length - 1
        if (todayIndex >= 0) {
          const currentValue = newDays[todayIndex][habitKey] as number
          newDays[todayIndex] = {
            ...newDays[todayIndex],
            [habitKey]: currentValue + amount,
          }
        }
        return { ...prev, days: newDays }
      })
    }
    
    try {
      await api.post('/fitness/habits/quick', { habit, amount })
      await load()
      onChanged()
    } catch (err) {
      // Rollback optimistic update
      if (data) {
        setData((prev) => {
          if (!prev) return prev
          const newDays = [...prev.days]
          const todayIndex = newDays.length - 1
          if (todayIndex >= 0) {
            const currentValue = newDays[todayIndex][habitKey] as number
            newDays[todayIndex] = {
              ...newDays[todayIndex],
              [habitKey]: Math.max(0, currentValue - amount),
            }
          }
          return { ...prev, days: newDays }
        })
      }
      setError(err instanceof ApiError ? err.message : t('habit.addError'))
    } finally {
      setBusy(null)
      setPendingHabits((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }
  }

  return (
    <Card>
      {offlineQueueLength > 0 && (
        <div className="flex items-center justify-between gap-2 border-b border-warn/30 bg-warn/5 px-4 py-2 text-warn text-[11px]">
          <span>Syncing {offlineQueueLength} change{offlineQueueLength > 1 ? 's' : ''}…</span>
          <span className="animate-pulse" aria-hidden="true">⟳</span>
        </div>
      )}
      <div className="flex items-start justify-between gap-3 px-4 py-3">
        <div>
          <h2 className="font-semibold text-content">{t('habit.title')}</h2>
          <p className="text-[12px] text-muted">{t('habit.subtitle')}</p>
        </div>
        <span className="text-[11px] text-muted">{t('habit.days')}</span>
      </div>

      {error && (
        <div className="mx-4 mb-3 flex items-center justify-between gap-3 rounded-lg border border-loss/30 bg-loss/5 px-3 py-2">
          <p className="text-[12px] text-loss">{error}</p>
          <button type="button" onClick={() => void load()} className="text-[12px] text-accent hover:underline">
            {t('habit.retry')}
          </button>
        </div>
      )}

      {!data ? (
        <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2" role="status" aria-label={t('habit.loading')}>
          {ROWS.map((row) => (
            <div key={row.key} className="h-24 animate-pulse rounded-lg bg-surface-2" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2">
          {ROWS.map((row) => {
            const target = data.targets[row.targetKey]
            const today = data.days[data.days.length - 1]?.[row.key] ?? 0
            return (
              <div key={row.key} className="rounded-lg border border-line p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[12px] font-medium text-content">{t(row.labelKey)}</span>
                  <span className="num text-[11px] text-muted">
                    {formatValue(today, row.unit)}
                    <span className="text-muted"> / {formatValue(target, row.unit)}</span>
                  </span>
                </div>

                <div className="mt-2 flex h-7 gap-1" aria-label={t('habit.dayLabel', { label: t(row.labelKey) })}>
                  {data.days.map((day) => {
                    const value = day[row.key]
                    const percent = target > 0 ? Math.min(100, (value / target) * 100) : 0
                    return (
                      <div
                        key={day.date}
                        className="flex flex-1 items-end overflow-hidden rounded-sm bg-surface-2"
                        role="img"
                        aria-label={t('habit.valueOnDate', { label: t(row.labelKey), value: formatValue(value, row.unit), date: day.date })}
                        title={t('habit.valueOnDate', { label: t(row.labelKey), value: formatValue(value, row.unit), date: day.date })}
                      >
                        {value > 0 && (
                          <div
                            className={`w-full rounded-sm ${row.color}`}
                            style={{ height: `${Math.max(8, percent)}%` }}
                          />
                        )}
                      </div>
                    )
                  })}
                </div>

                <div className="mt-2 flex flex-wrap gap-1.5">
                  {row.quick.map((quick) => {
                    const key = `${quick.habit}:${quick.amount}`
                    const isPending = pendingHabits.has(key)
                    return (
                      <button
                        key={quick.label}
                        type="button"
                        onClick={() => void add(quick.habit, quick.amount)}
                        disabled={busy !== null || isPending}
                        className="rounded-md border border-line bg-surface-2 px-2 py-1 text-[11px] font-medium text-content transition-colors hover:bg-surface-3 disabled:opacity-40"
                      >
                        {busy === key ? t('habit.adding') : isPending ? `⟳ ${quick.label}` : quick.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}
