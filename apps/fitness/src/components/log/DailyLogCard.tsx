import { useState, useEffect } from 'react'
import { api, ApiError } from '../../lib/api'
import { addDays, detectTimezone, localDate } from '../../lib/timezone'
import { useEntitlement } from '../../lib/useEntitlement'
import { useAuth } from '../../lib/auth'
import { Button, Card } from '../ui'
import { Alert } from '../feedback'
import { Icon } from '../icons'
import { useLocale } from '../../i18n'
import type { TranslationKey } from '../../i18n/en'

type ActivityType = 'workout' | 'nutrition' | 'sleep' | 'water' | 'custom'

const ACTIVITY_TYPES: { id: ActivityType; labelKey: TranslationKey; icon: string }[] = [
  { id: 'workout', labelKey: 'log.type.workout', icon: '💪' },
  { id: 'nutrition', labelKey: 'log.type.nutrition', icon: '🍎' },
  { id: 'sleep', labelKey: 'log.type.sleep', icon: '😴' },
  { id: 'water', labelKey: 'log.type.water', icon: '💧' },
  { id: 'custom', labelKey: 'log.type.custom', icon: '📝' },
]

type Props = {
  onChanged: () => void
}

export function DailyLogCard({ onChanged }: Props) {
  const { t } = useLocale()
  const { user } = useAuth()
  const entitlement = useEntitlement(user?.id)
  const [day, setDay] = useState<'today' | 'yesterday'>('today')
  const [type, setType] = useState<ActivityType>('workout')
  const [activity, setActivity] = useState('')
  const [durationMin, setDurationMin] = useState('')
  const [calories, setCalories] = useState('')
  const [waterMl, setWaterMl] = useState('')
  const [protein, setProtein] = useState('')
  const [carbs, setCarbs] = useState('')
  const [fat, setFat] = useState('')
  const [hours, setHours] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [undoScanId, setUndoScanId] = useState<string | null>(null)
  const [undoingMeal, setUndoingMeal] = useState(false)

  const timezone = detectTimezone()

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMessage(null)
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
        ...(day === 'yesterday' ? { date: addDays(localDate(timezone), -1) } : {}),
        timezone,
      })
      setMessage({ kind: 'success', text: day === 'yesterday' ? t('log.loggedSuccessYesterday') : t('log.loggedSuccessToday') })
      setActivity(''); setDurationMin(''); setCalories(''); setWaterMl(''); setProtein(''); setCarbs(''); setFat(''); setHours('')
      onChanged()
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'already_logged_today') {
        setMessage({ kind: 'error', text: t('log.alreadyLogged') })
      } else {
        setMessage({ kind: 'error', text: err instanceof ApiError ? err.message : 'Failed to log.' })
      }
    } finally {
      setBusy(false)
    }
  }

  const undoMeal = async () => {
    if (!undoScanId || undoingMeal) return
    setUndoingMeal(true)
    try {
      await api.post('/fitness/log/scan/undo', { scan_id: undoScanId })
      setUndoScanId(null)
      setMessage({ kind: 'success', text: t('log.mealUndone') })
      onChanged()
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setUndoScanId(null)
        setMessage({ kind: 'success', text: t('log.mealUndone') })
      } else {
        setMessage({ kind: 'error', text: t('log.undoFailed') })
      }
    } finally {
      setUndoingMeal(false)
    }
  }

  return (
    <>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-content">
              {day === 'yesterday' ? t('log.yesterday') : t('log.today')}
            </h2>
            <p className="mt-0.5 text-[12px] text-muted">{t('log.subtitle')}</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="px-4 py-4">
          {/* Day toggle */}
          <div className="mb-4 inline-flex rounded-lg border border-line bg-surface-2 p-1" role="group" aria-label={t('log.dateAria')}>
            {(['today', 'yesterday'] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setDay(option)}
                aria-pressed={day === option}
                className={`tap rounded-md px-3 text-[12px] font-medium transition-colors ${day === option ? 'bg-accent text-accent-fg' : 'text-muted hover:text-content'}`}
              >
                {option === 'today' ? t('log.today') : t('log.yesterday')}
              </button>
            ))}
          </div>
          {/* Type selector */}
          <div className="scroll-x scroll-x-pad mb-4 min-w-0">
            {ACTIVITY_TYPES.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setType(a.id)}
                aria-pressed={type === a.id}
                className={`flex min-h-[72px] w-[74px] flex-col items-center justify-center gap-1.5 rounded-lg border px-2 py-2 transition-colors ${type === a.id ? 'border-accent bg-accent/10 text-accent' : 'border-line text-muted hover:bg-surface-2 hover:text-content'}`}
              >
                <span className="text-xl" aria-hidden="true">{a.icon}</span>
                <span className="text-[12px] font-medium">{t(a.labelKey)}</span>
              </button>
            ))}
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="log-activity" className="mb-1 block text-[12px] font-medium text-content">{t('log.activity')}</label>
              <input id="log-activity" type="text" placeholder={t('log.activityPlaceholder')} className="input" value={activity} onChange={(e) => setActivity(e.target.value)} />
            </div>

            {type === 'workout' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="log-duration" className="mb-1 block text-[12px] font-medium text-content">{t('log.duration')}</label>
                  <input id="log-duration" type="number" inputMode="numeric" className="input" value={durationMin} onChange={(e) => setDurationMin(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="log-calories" className="mb-1 block text-[12px] font-medium text-content">{t('log.calories')}</label>
                  <input id="log-calories" type="number" inputMode="numeric" className="input" value={calories} onChange={(e) => setCalories(e.target.value)} />
                </div>
              </div>
            )}

            {type === 'nutrition' && (
              <>
                <div>
                  <label htmlFor="log-nutrition-calories" className="mb-1 block text-[12px] font-medium text-content">{t('log.calories')}</label>
                  <input id="log-nutrition-calories" type="number" inputMode="numeric" className="input" value={calories} onChange={(e) => setCalories(e.target.value)} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {([
                    [t('log.protein'), protein, setProtein, 'log-protein'] as const,
                    [t('log.carbs'), carbs, setCarbs, 'log-carbs'] as const,
                    [t('log.fat'), fat, setFat, 'log-fat'] as const,
                  ]).map(([label, value, setter, id]) => (
                    <div key={id}>
                      <label htmlFor={id} className="mb-1 block text-[12px] font-medium text-content">{label}</label>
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
                <label htmlFor="log-hours" className="mb-1 block text-[12px] font-medium text-content">{t('log.hours')}</label>
                <input id="log-hours" type="number" step="0.5" inputMode="decimal" className="input" value={hours} onChange={(e) => setHours(e.target.value)} />
              </div>
            )}

            {type === 'water' && (
              <div>
                <label htmlFor="log-water" className="mb-1 block text-[12px] font-medium text-content">{t('log.water')}</label>
                <input id="log-water" type="number" inputMode="numeric" className="input" value={waterMl} onChange={(e) => setWaterMl(e.target.value)} />
              </div>
            )}

            {type === 'custom' && (
              <div>
                <label htmlFor="log-custom-activity" className="mb-1 block text-[12px] font-medium text-content">{t('log.customActivityLabel')}</label>
                <input id="log-custom-activity" type="text" placeholder={t('log.customActivityPlaceholder')} className="input" value={activity} onChange={(e) => setActivity(e.target.value)} />
                <p className="mt-1 text-[11px] text-muted">{t('log.customActivityHint')}</p>
              </div>
            )}
          </div>
          {message && (
            <div className="mt-4">
              <Alert
                tone={message.kind === 'success' ? 'success' : 'danger'}
                action={undoScanId ? (
                  <button type="button" onClick={() => void undoMeal()} disabled={undoingMeal} className="tap rounded px-2 text-[12px] font-medium text-accent hover:underline disabled:opacity-40">
                    {undoingMeal ? t('log.undoing') : t('log.mealUndo')}
                  </button>
                ) : undefined}
              >
                {message.text}
              </Alert>
            </div>
          )}

          <Button type="submit" className="mt-5 w-full" loading={busy}>
            {day === 'yesterday' ? t('log.submitYesterday') : t('log.submit')}
          </Button>
        </form>
      </Card>
    </>
  )
}
