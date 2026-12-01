import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, api, getQueueLength, subscribeToQueueChanges } from '../lib/api'
import { useAuth } from '../lib/auth'
import { addDays, detectTimezone, localDate } from '../lib/timezone'
import { useEntitlement } from '../lib/useEntitlement'
import { Button, Card } from '../components/ui'
import { Alert, EmptyState, Skeleton } from '../components/feedback'
import { Icon } from '../components/icons'
import { ScanFoodModal } from '../components/food/ScanFoodModal'
import { EditLogModal } from '../components/EditLogModal'
import { useLocale } from '../i18n'
import type { TranslationKey } from '../i18n/en'
import type { FitnessLog } from '../lib/types'

type ActivityType = 'workout' | 'nutrition' | 'sleep' | 'water' | 'custom'

const ACTIVITY_TYPES: { id: ActivityType; label: string; icon: string }[] = [
  { id: 'workout', label: 'Workout', icon: '💪' },
  { id: 'nutrition', label: 'Nutrition', icon: '🍎' },
  { id: 'sleep', label: 'Sleep', icon: '😴' },
  { id: 'water', label: 'Water', icon: '💧' },
  { id: 'custom', label: 'Custom', icon: '📝' },
]

/** The activity type names, in the member's language. */
const ACTIVITY_LABEL_KEYS: Record<ActivityType, TranslationKey> = {
  workout: 'log.type.workout',
  nutrition: 'log.type.nutrition',
  sleep: 'log.type.sleep',
  water: 'log.type.water',
  custom: 'log.type.custom',
}

export default function Log() {
  const { user, loading: authLoading } = useAuth()
  const entitlement = useEntitlement(user?.id)
  const { t } = useLocale()
  const [type, setType] = useState<ActivityType>('workout')
  const [activity, setActivity] = useState('')
  const [durationMin, setDurationMin] = useState<string>('')
  const [calories, setCalories] = useState<string>('')
  const [waterMl, setWaterMl] = useState<string>('')
  const [protein, setProtein] = useState<string>('')
  const [carbs, setCarbs] = useState<string>('')
  const [fat, setFat] = useState<string>('')
  const [hours, setHours] = useState<string>('')
  const [day, setDay] = useState<'today' | 'yesterday'>('today')
  const [busy, setBusy] = useState(false)
  const [scanOpen, setScanOpen] = useState(false)
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [alreadyLogged, setAlreadyLogged] = useState(false)
  const [undoScanId, setUndoScanId] = useState<string | null>(null)
  const [undoingMeal, setUndoingMeal] = useState(false)
  const [dayLogs, setDayLogs] = useState<FitnessLog[]>([])
  const [logsLoading, setLogsLoading] = useState(true)
  const [logsError, setLogsError] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [editingLog, setEditingLog] = useState<FitnessLog | null>(null)
  const [offlineQueueLength, setOfflineQueueLength] = useState(0)
  const [pendingLogId, setPendingLogId] = useState<string | null>(null)
  const [menuLogId, setMenuLogId] = useState<string | null>(null)
  const [swipingLogId, setSwipingLogId] = useState<string | null>(null)
  const [undoDelete, setUndoDelete] = useState<{ log: FitnessLog; timeout: ReturnType<typeof setTimeout> } | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const timezone = detectTimezone()
  const today = localDate(timezone)
  const yesterday = addDays(today, -1)
  const targetDate = day === 'today' ? today : yesterday

  // Subscribe to offline queue changes
  useEffect(() => {
    const unsubscribe = subscribeToQueueChanges(() => {
      setOfflineQueueLength(getQueueLength())
    })
    setOfflineQueueLength(getQueueLength())
    return unsubscribe
  }, [])

  // Reset irrelevant fields when activity type changes
  useEffect(() => {
    if (type === 'workout') {
      setWaterMl('')
      setProtein('')
      setCarbs('')
      setFat('')
      setHours('')
    } else if (type === 'nutrition') {
      setDurationMin('')
      setWaterMl('')
      setHours('')
    } else if (type === 'sleep') {
      setDurationMin('')
      setCalories('')
      setWaterMl('')
      setProtein('')
      setCarbs('')
      setFat('')
    } else if (type === 'water') {
      setDurationMin('')
      setCalories('')
      setProtein('')
      setCarbs('')
      setFat('')
      setHours('')
    } else if (type === 'custom') {
      setDurationMin('')
      setCalories('')
      setWaterMl('')
      setProtein('')
      setCarbs('')
      setFat('')
      setHours('')
    }
  }, [type])

  // The entries for the selected day are shown right here, so a member never
  // has to leave this page to find out what they already logged.
  useEffect(() => {
    if (!user) return
    let cancelled = false
    api
      .get<{ logs: FitnessLog[] }>(`/fitness/logs?start=${targetDate}&end=${targetDate}`)
      .then((data) => {
        if (cancelled) return
        setDayLogs(data.logs)
        setLogsLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setDayLogs([])
        setLogsError('Could not load your entries.')
        setLogsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [user, targetDate, refresh])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMessage(null)
    setAlreadyLogged(false)
    
    const logId = `temp-${Date.now()}`
    setPendingLogId(logId)
    
    // Optimistic log entry
    const optimisticLog: FitnessLog = {
      id: logId,
      user_id: user?.id ?? '',
      type,
      activity: activity.trim(),
      duration_min: durationMin ? parseInt(durationMin) : null,
      calories: calories ? parseInt(calories) : null,
      water_ml: waterMl ? parseInt(waterMl) : null,
      protein_g: protein ? parseFloat(protein) : null,
      carbs_g: carbs ? parseFloat(carbs) : null,
      fat_g: fat ? parseFloat(fat) : null,
      sets: null,
      reps: null,
      weight: null,
      hours: hours ? parseFloat(hours) : null,
      quality: null,
      label: null,
      value: null,
      note: null,
      date: targetDate,
      recorded_at: new Date().toISOString(),
      created_at: Date.now(),
      updated_at: Date.now(),
      source: 'manual',
    }
    
    // Optimistically add to list
    setDayLogs((prev) => [optimisticLog, ...prev])
    
    try {
      await api.post('/fitness/log', {
        type,
        activity: activity.trim(),
        duration_min: durationMin ? parseInt(durationMin) : null,
        calories: calories ? parseInt(calories) : null,
        water_ml: waterMl ? parseInt(waterMl) : null,
        protein_g: protein ? parseFloat(protein) : null,
        carbs_g: carbs ? parseFloat(carbs) : null,
        fat_g: fat ? parseFloat(fat) : null,
        hours: hours ? parseFloat(hours) : null,
        ...(day === 'yesterday' ? { date: yesterday } : {}),
        timezone,
      })
      setMessage({ kind: 'success', text: `Logged ${day === 'yesterday' ? 'for yesterday' : 'successfully'}!` })
      setRefresh((value) => value + 1)
      setActivity('')
      setDurationMin('')
      setCalories('')
      setWaterMl('')
      setProtein('')
      setCarbs('')
      setFat('')
      setHours('')
    } catch (err: unknown) {
      // Rollback optimistic log on error
      setDayLogs((prev) => prev.filter((log) => log.id !== logId))
      
      if (err instanceof ApiError && err.code === 'already_logged_today') {
        const label = t(ACTIVITY_LABEL_KEYS[type])
        setAlreadyLogged(true)
        setMessage({
          kind: 'error',
          text:
            day === 'yesterday'
              ? `${label} is already logged for yesterday. Edit it in the entries below.`
              : `${label} is already logged for today. Edit it in the entries below, or use "Scan food" to add a meal.`,
        })
      } else {
        setMessage({
          kind: 'error',
          text: err instanceof ApiError ? err.message : 'Failed to log activity.',
        })
      }
    } finally {
      setBusy(false)
      setPendingLogId(null)
    }
  }

  const undoMeal = async () => {
    if (!undoScanId || undoingMeal) return
    
    // Optimistically remove the meal from the log
    const removedLog = dayLogs.find((log) => log.scan_id === undoScanId)
    if (removedLog) {
      setDayLogs((prev) => prev.filter((log) => log.scan_id !== undoScanId))
    }
    
    setUndoingMeal(true)
    try {
      await api.post('/fitness/log/scan/undo', { scan_id: undoScanId })
      setUndoScanId(null)
      setMessage({ kind: 'success', text: "Meal removed from today's total." })
      setRefresh((value) => value + 1)
    } catch (err) {
      // Rollback on error
      if (removedLog) {
        setDayLogs((prev) => [removedLog, ...prev])
      }
      if (err instanceof ApiError && err.status === 404) {
        setUndoScanId(null)
        setMessage({ kind: 'success', text: 'That meal was already removed.' })
      } else {
        setMessage({ kind: 'error', text: 'Could not undo that meal. Please try again.' })
      }
    } finally {
      setUndoingMeal(false)
    }
  }

  const handleDeleteLog = async (log: FitnessLog) => {
    if (log.id.startsWith('temp-')) {
      // Remove optimistic log immediately
      setDayLogs((prev) => prev.filter((l) => l.id !== log.id))
      return
    }
    // Optimistically remove
    setDayLogs((prev) => prev.filter((l) => l.id !== log.id))
    // Show undo toast
    const timeout = setTimeout(() => {
      setUndoDelete(null)
    }, 5000)
    setUndoDelete({ log, timeout })
    try {
      await api.del(`/fitness/log/${log.id}`)
      setRefresh((value) => value + 1)
    } catch (err) {
      // Rollback on error
      clearTimeout(timeout)
      setUndoDelete(null)
      setDayLogs((prev) => [log, ...prev])
      setMessage({ kind: 'error', text: err instanceof ApiError ? err.message : 'Could not delete entry.' })
    }
  }

  const handleUndoDelete = () => {
    if (!undoDelete) return
    clearTimeout(undoDelete.timeout)
    setDayLogs((prev) => [undoDelete.log, ...prev])
    setUndoDelete(null)
    setMessage({ kind: 'success', text: 'Entry restored.' })
  }

  // Close menu on outside click or Escape
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuLogId(null)
        setSwipingLogId(null)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuLogId(null)
        setSwipingLogId(null)
      }
    }
    if (menuLogId || swipingLogId) {
      document.addEventListener('mousedown', handleClickOutside)
      document.addEventListener('keydown', handleKeyDown)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuLogId, swipingLogId])

  if (authLoading) {
    return (
      <div className="flex flex-col gap-4" role="status" aria-label="Loading">
        <Skeleton className="h-64 w-full" label="Loading the log form" />
      </div>
    )
  }

  if (!user) {
    return (
      <Card className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-lg font-semibold text-content">{t('log.submit')}</h1>
        <p className="mt-2 text-[13px] text-muted">{t('log.signInToTrack')}</p>
        <Link to="/login" className="btn-primary mt-4 inline-flex">
          Sign in with Google
        </Link>
      </Card>
    )
  }

  const openScan = () => {
    if (entitlement && !entitlement.features.ai_tools) {
      setMessage({
        kind: 'error',
        text: 'AI food scan is part of Plus. Ask your coach to enable access, or add the meal manually below.',
      })
      return
    }
    setScanOpen(true)
  }

  return (
    <div className="flex flex-col gap-4 pb-[calc(var(--bottom-nav-h)+var(--safe-bottom)+1rem)]">
      {offlineQueueLength > 0 && (
        <div className="flex items-center justify-between gap-2 px-4 py-2 rounded-lg border border-warn/30 bg-warn/5 text-warn text-[12px]">
          <span>Syncing {offlineQueueLength} change{offlineQueueLength > 1 ? 's' : ''}…</span>
          <span className="animate-pulse" aria-hidden="true">⟳</span>
        </div>
      )}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-content">
              Log {day === 'yesterday' ? 'Yesterday' : 'Today'}
            </h1>
            <p className="mt-0.5 text-[13px] text-muted">{t('log.subtitle')}</p>
          </div>
          <Button variant="secondary" size="sm" onClick={openScan}>
            <Icon name="camera" size={16} />
            {t('log.scanFood')}
          </Button>
        </div>

        <form onSubmit={handleSubmit} className="px-4 py-4">
          <div
            className="mb-4 inline-flex rounded-lg border border-line bg-surface-2 p-1"
            role="group"
            aria-label="Log date"
          >
            {(['today', 'yesterday'] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setDay(option)}
                aria-pressed={day === option}
                className={`tap rounded-md px-3 text-[12px] font-medium transition-colors ${
                  day === option ? 'bg-accent text-accent-fg' : 'text-muted hover:text-content'
                }`}
              >
                {option === 'today' ? 'Today' : 'Yesterday'}
              </button>
            ))}
          </div>

          {/* Type selector - scrolls sideways on a narrow phone, and the row
              is padded so the last option is visibly half-cut rather than
              hiding the fact that more exists. */}
          <div className="scroll-x scroll-x-pad mb-4 min-w-0">
            {ACTIVITY_TYPES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setType(t.id)}
                aria-pressed={type === t.id}
                className={`flex min-h-[72px] w-[74px] flex-col items-center justify-center gap-1.5 rounded-lg border px-2 py-2 transition-colors ${
                  type === t.id
                    ? 'border-accent bg-accent/10 text-accent'
                    : 'border-line text-muted hover:bg-surface-2 hover:text-content'
                }`}
              >
                <span className="text-xl" aria-hidden="true">
                  {t.icon}
                </span>
                <span className="text-[12px] font-medium">{t.label}</span>
              </button>
            ))}
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="log-activity" className="mb-1 block text-[12px] font-medium text-content">
                Activity
              </label>
              <input
                id="log-activity"
                type="text"
                placeholder={t('log.activityPlaceholder')}
                className="input"
                value={activity}
                onChange={(e) => setActivity(e.target.value)}
              />
            </div>

            {type === 'workout' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                <label htmlFor="log-duration" className="mb-1 block text-[12px] font-medium text-content">
                  {t('log.duration')}
                </label>
                  <input
                    id="log-duration"
                    type="number"
                    inputMode="numeric"
                    className="input"
                    value={durationMin}
                    onChange={(e) => setDurationMin(e.target.value)}
                  />
                </div>
                <div>
                <label htmlFor="log-calories" className="mb-1 block text-[12px] font-medium text-content">
                  {t('log.calories')}
                </label>
                  <input
                    id="log-calories"
                    type="number"
                    inputMode="numeric"
                    className="input"
                    value={calories}
                    onChange={(e) => setCalories(e.target.value)}
                  />
                </div>
              </div>
            )}

            {type === 'nutrition' && (
              <>
                <div>
                <label htmlFor="log-nutrition-calories" className="mb-1 block text-[12px] font-medium text-content">
                  {t('log.calories')}
                </label>
                  <input
                    id="log-nutrition-calories"
                    type="number"
                    inputMode="numeric"
                    className="input"
                    value={calories}
                    onChange={(e) => setCalories(e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(
                    [
                      [t('log.protein'), protein, setProtein, 'log-protein'] as const,
                      [t('log.carbs'), carbs, setCarbs, 'log-carbs'] as const,
                      [t('log.fat'), fat, setFat, 'log-fat'] as const,
                    ]
                  ).map(([label, value, setter, id]) => (
                    <div key={id}>
                      <label htmlFor={id} className="mb-1 block text-[12px] font-medium text-content">
                        {label}
                      </label>
                      <div className="flex flex-col gap-1">
                        <input
                          id={id}
                          type="number"
                          inputMode="decimal"
                          className="input min-w-0 px-2"
                          value={value}
                          onChange={(e) => setter(e.target.value)}
                        />
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Quick add" role="group">
                          {[1, 5, 10, 25].map((inc) => (
                            <button
                              key={inc}
                              type="button"
                              onClick={() => {
                                const current = parseFloat(value) || 0
                                const next = Math.min(current + inc, 500)
                                setter(next.toFixed(1))
                              }}
                              className="tap min-h-[44px] min-w-[44px] flex items-center justify-center rounded border border-line bg-surface-2 px-3 py-2 text-[13px] font-medium text-muted active:scale-[0.96] active:bg-surface-3 hover:bg-surface-3 hover:text-content transition-transform transition-colors"
                              aria-label={`Add ${inc}g`}
                            >
                              +{inc}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {type === 'sleep' && (
              <div>
                <label htmlFor="log-hours" className="mb-1 block text-[12px] font-medium text-content">
                  {t('log.hours')}
                </label>
                <input
                  id="log-hours"
                  type="number"
                  step="0.5"
                  inputMode="decimal"
                  className="input"
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                />
              </div>
            )}

            {type === 'water' && (
              <div>
                <label htmlFor="log-water" className="mb-1 block text-[12px] font-medium text-content">
                  {t('log.water')}
                </label>
                <input
                  id="log-water"
                  type="number"
                  inputMode="numeric"
                  className="input"
                  value={waterMl}
                  onChange={(e) => setWaterMl(e.target.value)}
                />
              </div>
            )}

            {type === 'custom' && (
              <div>
                <label htmlFor="log-custom-activity" className="mb-1 block text-[12px] font-medium text-content">
                  {t('log.customActivityLabel')}
                </label>
                <input
                  id="log-custom-activity"
                  type="text"
                  placeholder={t('log.customActivityPlaceholder')}
                  className="input"
                  value={activity}
                  onChange={(e) => setActivity(e.target.value)}
                />
                <p className="mt-1 text-[11px] text-muted">{t('log.customActivityHint')}</p>
              </div>
            )}
          </div>

          {message && (
            <div className="mt-4">
              <Alert
                tone={message.kind === 'success' ? 'success' : 'danger'}
                action={
                  alreadyLogged && day === 'today' ? (
                    <Link to="/dashboard" className="text-[12px] font-medium text-accent hover:underline">
                      Dashboard
                    </Link>
                  ) : undoScanId ? (
                    <button
                      type="button"
                      onClick={() => void undoMeal()}
                      disabled={undoingMeal}
                      className="tap rounded px-2 text-[12px] font-medium text-accent hover:underline disabled:opacity-40"
                    >
                      {undoingMeal ? 'Undoing…' : 'Undo'}
                    </button>
                  ) : undoDelete ? (
                    <button
                      type="button"
                      onClick={() => void handleUndoDelete()}
                      className="tap rounded px-2 text-[12px] font-medium text-accent hover:underline"
                    >
                      Undo
                    </button>
                  ) : undefined
                }
              >
                {message.text}
              </Alert>
            </div>
          )}

          {undoDelete && !message && (
            <div className="mt-4">
              <Alert tone="success" action={
                <button
                  type="button"
                  onClick={() => void handleUndoDelete()}
                  className="tap rounded px-2 text-[12px] font-medium text-accent hover:underline"
                >
                  Undo
                </button>
              }>
                Entry deleted.
              </Alert>
            </div>
          )}

          <Button type="submit" className="mt-5 w-full" loading={busy}>
            {day === 'yesterday' ? t('log.submitYesterday') : t('log.submit')}
          </Button>
        </form>
      </Card>

      <Card>
        <div className="border-b border-line px-4 py-3">
          <h2 className="font-semibold text-content">
            {day === 'yesterday' ? t('log.yesterdayEntries') : t('log.todayEntries')}
          </h2>
          <p className="mt-0.5 text-[12px] text-muted">
            {t('log.entriesSubtitle')}
          </p>
        </div>

        {logsLoading ? (
          <div className="flex flex-col gap-2 p-4" role="status" aria-label="Loading entries">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : logsError ? (
          <div className="p-4">
            <Alert tone="danger">{logsError}</Alert>
          </div>
        ) : dayLogs.length === 0 ? (
          <EmptyState
            icon="plus-circle"
            title={day === 'yesterday' ? t('log.noEntriesYesterday') : t('log.noEntries')}
            description={
              day === 'yesterday'
                ? 'Your streak starts with one entry — even a short one counts.'
                : 'Your streak starts with one entry — even a short one counts.'
            }
          />
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {dayLogs.map((log) => {
              const meta = ACTIVITY_TYPES.find((entry) => entry.id === log.type)
              const summary =
                log.calories != null
                  ? `${log.calories.toLocaleString('en-US')} kcal`
                  : log.water_ml != null
                    ? `${log.water_ml.toLocaleString('en-US')} ml`
                    : log.hours != null
                      ? `${log.hours}h`
                      : log.duration_min != null
                        ? `${log.duration_min} min`
                        : ''
              const isSwiping = swipingLogId === log.id
              return (
                <li key={log.id} className="relative">
                  <div
                    tabIndex={0}
                    role="listitem"
                    onKeyDown={(e) => { if (e.key === 'Delete') { e.preventDefault(); handleDeleteLog(log); } }}
                    className={`flex items-center gap-3 px-4 py-3 transition-transform duration-200 ease-out ${isSwiping ? 'translate-x-[-80px]' : ''}`}
                    onTouchStart={(e) => {
                      const touch = e.touches[0]
                      ;(e.currentTarget as HTMLElement).dataset.startX = String(touch.clientX)
                    }}
                    onTouchMove={(e) => {
                      const startX = Number((e.currentTarget as HTMLElement).dataset.startX)
                      if (!startX) return
                      const deltaX = e.touches[0].clientX - startX
                      if (deltaX < -60 && !isSwiping) { setSwipingLogId(log.id); setMenuLogId(null); }
                      else if (deltaX > -30 && isSwiping) setSwipingLogId(null)
                    }}
                    onTouchEnd={() => {
                      if (isSwiping) setSwipingLogId(null)
                    }}
                    onMouseDown={(e) => {
                      if (e.button !== 0) return
                      const startX = e.clientX
                      const onMouseMove = (moveE: MouseEvent) => {
                        const deltaX = moveE.clientX - startX
                        if (deltaX < -80 && !isSwiping) { setSwipingLogId(log.id); setMenuLogId(null); }
                        else if (deltaX > -40 && isSwiping) setSwipingLogId(null)
                      }
                      const onMouseUp = () => {
                        document.removeEventListener('mousemove', onMouseMove)
                        document.removeEventListener('mouseup', onMouseUp)
                      }
                      document.addEventListener('mousemove', onMouseMove)
                      document.addEventListener('mouseup', onMouseUp)
                    }}
                    style={{ touchAction: 'pan-y' }}
                  >
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-base"
                      aria-hidden="true"
                    >
                      {meta?.icon ?? ''}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-content">
                        {meta ? t(ACTIVITY_LABEL_KEYS[meta.id]) : log.type}
                      </p>
                      <p className="truncate text-[12px] text-muted">{log.activity || 'No details'}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {summary && <span className="num text-[13px] text-muted">{summary}</span>}
                      {log.id.startsWith('temp-') && (
                        <span className="text-[10px] font-medium text-warn bg-warn/10 px-1.5 py-0.5 rounded" aria-label="Pending sync">
                          Pending
                        </span>
                      )}
                      <div className="relative" ref={menuRef}>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setMenuLogId(log.id === menuLogId ? null : log.id); setSwipingLogId(null); }}
                          className="tap flex items-center justify-center rounded-md text-[12px] text-muted transition-colors hover:bg-surface-2 hover:text-content"
                          aria-label="More options"
                        >
                          <Icon name="more-horizontal" size={16} />
                        </button>
                        {menuLogId === log.id && (
                          <div
                            className="absolute right-0 top-full mt-1 min-w-[140px] rounded-lg border border-line bg-surface shadow-lg py-1 z-10"
                            role="menu"
                          >
                            <button
                              type="button"
                              onClick={() => { setEditingLog(log); setMenuLogId(null); }}
                              className="w-full px-3 py-2 text-left text-[13px] text-content hover:bg-surface-2"
                              role="menuitem"
                            >
                              {t('log.edit')}
                            </button>
                            <button
                              type="button"
                              onClick={() => { handleDeleteLog(log); setMenuLogId(null); }}
                              className="w-full px-3 py-2 text-left text-[13px] text-loss hover:bg-surface-2"
                              role="menuitem"
                            >
                              {t('log.delete')}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  <div
                    className="absolute inset-y-0 right-0 w-[80px] flex items-center justify-center bg-loss border-l border-loss/30 rounded-r-lg transition-opacity duration-200 ease-out"
                    style={{ opacity: isSwiping ? 1 : 0, pointerEvents: isSwiping ? 'auto' : 'none' }}
                  >
                    <button
                      type="button"
                      onClick={() => { handleDeleteLog(log); setSwipingLogId(null); }}
                      className="tap min-h-[44px] px-4 py-2 rounded-lg bg-loss text-loss-fg hover:bg-loss/90 transition-colors"
                    >
                      {t('log.delete')}
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Card>

      {editingLog && (
        <EditLogModal
          log={editingLog}
          today={today}
          onClose={() => setEditingLog(null)}
          onSaved={() => {
            setEditingLog(null)
            setRefresh((value) => value + 1)
          }}
        />
      )}

      <ScanFoodModal
        key={scanOpen ? 'open' : 'closed'}
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        onLogged={(meal) => {
          setMessage({
            kind: 'success',
            text: `Meal logged — about ${meal.calories.toLocaleString('en-US')} kcal added to today.`,
          })
          setUndoScanId(meal.scanId)
          setType('nutrition')
          setRefresh((value) => value + 1)
        }}
      />
    </div>
  )
}
