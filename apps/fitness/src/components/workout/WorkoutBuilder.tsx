import { useEffect, useRef, useState } from 'react'
import { ApiError, api, queueMutation } from '../../lib/api'
import { WORKOUT_TEMPLATES, muscleLabel, type WorkoutTemplate } from '../../lib/exercises'
import type { Exercise, Routine } from '../../lib/types'
import { useLocale } from '../../i18n'
import { Alert } from '../feedback'
import { Button, Input } from '../ui'

type DraftSet = { reps: string; weight: string; rpe: string }
type DraftExercise = {
  key: string
  exercise_id?: string
  name: string
  muscle?: string | null
  equipment?: string | null
  sets: DraftSet[]
}

export type WorkoutSavedInfo = { sets: number; exercises: number; queued: boolean }

type Props = {
  /** YYYY-MM-DD the session is recorded under. */
  date: string
  timezone: string
  initialRoutineId?: string | null
  onSaved: (info: WorkoutSavedInfo) => void
}

const emptySet = (): DraftSet => ({ reps: '', weight: '', rpe: '' })
const REST_OPTIONS = [60, 90, 120, 180]

function formatClock(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function newKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Gym-mode workout builder: pick exercises from the library (or invent one),
 * enter sets/reps/weight, use the rest + session timers, and save. Saving
 * upserts into the day's fitness_logs workout row server-side, so building
 * two workouts in a day is fine. If the request fails for network reasons
 * the payload (with a stable client id the server dedupes on) is queued for
 * replay when connectivity returns.
 */
export default function WorkoutBuilder({ date, timezone, initialRoutineId, onSaved }: Props) {
  const { t } = useLocale()
  const [drafts, setDrafts] = useState<DraftExercise[]>([])
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Exercise[]>([])
  const [searchOpen, setSearchOpen] = useState(false)
  const [routines, setRoutines] = useState<Routine[]>([])
  const [libraryDown, setLibraryDown] = useState(false)
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [durationMin, setDurationMin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [activeRoutineId, setActiveRoutineId] = useState<string | null>(null)
  const appliedRoutineRef = useRef<string | null>(null)
  // One client id per draft workout: retries and offline-queue replays reuse
  // it, and the server returns the already-saved session instead of a copy.
  const sessionIdRef = useRef(newKey())

  // Session timer
  const [timerRunning, setTimerRunning] = useState(false)
  const [timerStartedAt, setTimerStartedAt] = useState<number | null>(null)
  const [elapsedSec, setElapsedSec] = useState(0)

  // Rest timer
  const [restEndsAt, setRestEndsAt] = useState<number | null>(null)
  const [restTotal, setRestTotal] = useState(90)
  const [restLeft, setRestLeft] = useState(0)

  useEffect(() => {
    if (!timerRunning || timerStartedAt == null) return
    const id = window.setInterval(() => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - timerStartedAt) / 1000)))
    }, 1000)
    return () => window.clearInterval(id)
  }, [timerRunning, timerStartedAt])

  useEffect(() => {
    if (restEndsAt == null) return
    const tick = () => {
      const left = Math.ceil((restEndsAt - Date.now()) / 1000)
      if (left <= 0) {
        setRestLeft(0)
        setRestEndsAt(null)
        try {
          navigator.vibrate?.([120, 60, 120])
        } catch {
          // Vibration is a progressive enhancement only.
        }
        return
      }
      setRestLeft(left)
    }
    tick()
    const id = window.setInterval(tick, 250)
    return () => window.clearInterval(id)
  }, [restEndsAt])

  const startRest = (seconds: number) => {
    setRestTotal(seconds)
    setRestLeft(seconds)
    setRestEndsAt(Date.now() + seconds * 1000)
  }

  const stopTimer = () => {
    setTimerRunning(false)
    if (timerStartedAt != null) {
      const minutes = Math.max(1, Math.round((Date.now() - timerStartedAt) / 60000))
      setDurationMin(String(minutes))
    }
  }

  // Routines (global starters + the member's own).
  useEffect(() => {
    let cancelled = false
    api
      .get<{ routines: Routine[] }>('/fitness/routines')
      .then((data) => {
        if (cancelled) return
        setRoutines(data.routines)
      })
      .catch(() => {
        if (!cancelled) setLibraryDown(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Exercise search (debounced). An empty query shows recently used + library.
  useEffect(() => {
    let cancelled = false
    const handle = window.setTimeout(() => {
      api
        .get<{ exercises: Exercise[] }>(
          `/fitness/exercises?q=${encodeURIComponent(query.trim())}&limit=8`,
        )
        .then((data) => {
          if (cancelled) return
          setResults(data.exercises)
          setLibraryDown(false)
        })
        .catch(() => {
          if (!cancelled) {
            setResults([])
            setLibraryDown(true)
          }
        })
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(handle)
    }
  }, [query])

  const addDraft = (draft: Omit<DraftExercise, 'key'>) => {
    setDrafts((prev) => {
      const exists = prev.some((d) =>
        draft.exercise_id
          ? d.exercise_id === draft.exercise_id
          : d.name.toLowerCase() === draft.name.toLowerCase(),
      )
      if (exists) return prev
      return [...prev, { ...draft, key: newKey() }]
    })
    setQuery('')
    setSearchOpen(false)
  }

  const applyRoutine = (routine: Routine) => {
    setActiveRoutineId(routine.id)
    if (!title) setTitle(routine.name)
    for (const item of routine.items) {
      const setCount = Math.min(10, Math.max(1, item.target_sets ?? 3))
      addDraft({
        exercise_id: item.exercise_id,
        name: item.name,
        muscle: item.muscle,
        equipment: item.equipment,
        sets: Array.from({ length: setCount }, () => ({
          reps: item.target_reps != null ? String(item.target_reps) : '',
          weight: '',
          rpe: '',
        })),
      })
    }
  }

  const applyTemplate = (template: WorkoutTemplate) => {
    if (!title) setTitle(template.activity)
    if (template.durationMin != null && !durationMin) setDurationMin(String(template.durationMin))
    for (const name of template.exerciseNames) {
      addDraft({ name, sets: [emptySet(), emptySet(), emptySet()] })
    }
  }

  // Deep link from the Exercises page: /log?builder=1&routine=<id>
  useEffect(() => {
    if (!initialRoutineId || appliedRoutineRef.current === initialRoutineId) return
    const routine = routines.find((r) => r.id === initialRoutineId)
    if (!routine) return
    appliedRoutineRef.current = initialRoutineId
    applyRoutine(routine)
    // applyRoutine reads title/duration state; run once per routine id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routines, initialRoutineId])

  const updateSet = (exerciseKey: string, setIndex: number, field: keyof DraftSet, value: string) => {
    setDrafts((prev) =>
      prev.map((d) =>
        d.key !== exerciseKey
          ? d
          : {
              ...d,
              sets: d.sets.map((s, i) => (i === setIndex ? { ...s, [field]: value } : s)),
            },
      ),
    )
  }

  const addSet = (exerciseKey: string) => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.key !== exerciseKey) return d
        const last = d.sets[d.sets.length - 1] ?? emptySet()
        return { ...d, sets: [...d.sets, { ...last }] }
      }),
    )
  }

  const removeSet = (exerciseKey: string, setIndex: number) => {
    setDrafts((prev) =>
      prev.map((d) =>
        d.key !== exerciseKey
          ? d
          : { ...d, sets: d.sets.length <= 1 ? d.sets : d.sets.filter((_, i) => i !== setIndex) },
      ),
    )
  }

  const removeExercise = (exerciseKey: string) => {
    setDrafts((prev) => prev.filter((d) => d.key !== exerciseKey))
  }

  const totals = drafts.reduce(
    (acc, d) => {
      for (const s of d.sets) {
        acc.sets += 1
        const reps = Number(s.reps)
        const weight = Number(s.weight)
        if (s.reps && s.weight && Number.isFinite(reps) && Number.isFinite(weight)) {
          acc.volume += reps * weight
        }
      }
      return acc
    },
    { sets: 0, volume: 0 },
  )

  const parseDrafts = (): { exercises: Record<string, unknown>[]; totalSets: number } | null => {
    const exercises: Record<string, unknown>[] = []
    let totalSets = 0
    for (const d of drafts) {
      const sets: { reps: number | null; weight: number | null; rpe: number | null }[] = []
      for (const s of d.sets) {
        const reps = s.reps.trim() === '' ? null : Number(s.reps)
        const weight = s.weight.trim() === '' ? null : Number(s.weight)
        const rpe = s.rpe.trim() === '' ? null : Number(s.rpe)
        if (
          (reps != null && (!Number.isInteger(reps) || reps < 0 || reps > 10_000)) ||
          (weight != null && (!Number.isFinite(weight) || weight < 0 || weight > 1_000)) ||
          (rpe != null && (!Number.isFinite(rpe) || rpe < 1 || rpe > 10))
        ) {
          return null
        }
        sets.push({ reps, weight, rpe })
      }
      totalSets += sets.length
      exercises.push({
        ...(d.exercise_id ? { exercise_id: d.exercise_id } : {}),
        name: d.name,
        muscle: d.muscle ?? undefined,
        equipment: d.equipment ?? undefined,
        sets,
      })
    }
    return { exercises, totalSets }
  }

  const handleSave = async () => {
    setError(null)
    if (drafts.length === 0) {
      setError(t('workout.atLeastOne'))
      return
    }
    const parsed = parseDrafts()
    if (!parsed) {
      setError(t('workout.checkNumbers'))
      return
    }
    let duration = durationMin.trim() === '' ? null : Number(durationMin)
    // Saving with the session timer still running should credit the real
    // elapsed time, not fall through to the server's per-set estimate.
    if (duration === null && timerRunning && timerStartedAt != null) {
      duration = Math.max(1, Math.round((Date.now() - timerStartedAt) / 60000))
    }
    if (duration != null && (!Number.isInteger(duration) || duration < 0 || duration > 1440)) {
      setError(t('workout.checkNumbers'))
      return
    }

    const payload = {
      id: sessionIdRef.current,
      date,
      timezone,
      title: title.trim() || undefined,
      note: note.trim() || undefined,
      duration_min: duration,
      ...(activeRoutineId ? { routine_id: activeRoutineId } : {}),
      exercises: parsed.exercises,
    }

    setBusy(true)
    try {
      const res = await api.post<{ session: { totals?: { sets: number }; exercises: unknown[] } }>(
        '/fitness/workouts',
        payload,
      )
      onSaved({
        sets: res.session.totals?.sets ?? parsed.totalSets,
        exercises: res.session.exercises.length,
        queued: false,
      })
    } catch (err) {
      if (err instanceof ApiError) {
        setError(
          err.code === 'workouts_unavailable' || err.status === 503
            ? t('log.workoutUnavailable')
            : err.message || t('log.workoutFailed'),
        )
        setBusy(false)
        return
      }
      // Network failure: queue the exact payload (same client id, so the
      // server dedupes the replay) using the existing offline machinery.
      queueMutation('/fitness/workouts', 'POST', payload).catch(() => undefined)
      onSaved({ sets: parsed.totalSets, exercises: drafts.length, queued: true })
    } finally {
      setBusy(false)
    }
  }

  const trimmedQuery = query.trim()
  const alreadyAddedNames = new Set(drafts.map((d) => d.name.toLowerCase()))

  return (
    <div className="flex flex-col gap-4">
      {libraryDown && (
        <Alert tone="info">{t('log.workoutUnavailable')}</Alert>
      )}

      {/* Routines / templates */}
      <div>
        <p className="mb-2 text-[12px] font-medium text-content">{t('workout.routines')}</p>
        {routines.length > 0 ? (
          <div className="scroll-x scroll-x-pad min-w-0">
            {routines.map((routine) => (
              <button
                key={routine.id}
                type="button"
                onClick={() => applyRoutine(routine)}
                className="mr-2 inline-flex min-h-[44px] shrink-0 flex-col items-start justify-center rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-left hover:border-accent"
              >
                <span className="text-[13px] font-medium text-content">{routine.name}</span>
                <span className="text-[11px] text-muted">
                  {routine.items.map((i) => i.name).join(' · ') || '—'}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {WORKOUT_TEMPLATES.map((template) => (
              <button
                key={template.name}
                type="button"
                onClick={() => applyTemplate(template)}
                className="tap rounded-full border border-line bg-surface-2 px-3 py-2 text-[12px] font-medium text-content hover:border-accent"
              >
                {template.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Title + timers + duration */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="workout-title" className="mb-1 block text-[12px] font-medium text-content">
            {t('workout.title')}
          </label>
          <Input
            id="workout-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Push day"
            autoComplete="off"
          />
        </div>
        <div>
          <label htmlFor="workout-duration" className="mb-1 block text-[12px] font-medium text-content">
            {t('log.duration')}
          </label>
          <Input
            id="workout-duration"
            type="number"
            inputMode="numeric"
            min={0}
            value={durationMin}
            onChange={(e) => setDurationMin(e.target.value)}
            placeholder="45"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface-2 px-3 py-2">
        <span className="text-[12px] font-medium text-content">{t('workout.sessionTimer')}</span>
        <span className="num text-[15px] font-semibold text-content" aria-live="off">
          {formatClock(elapsedSec)}
        </span>
        {timerRunning ? (
          <Button type="button" variant="secondary" size="sm" onClick={stopTimer}>
            {t('workout.stopTimer')}
          </Button>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              setTimerStartedAt(Date.now())
              setElapsedSec(0)
              setTimerRunning(true)
            }}
          >
            {t('workout.startTimer')}
          </Button>
        )}
        <span className="text-[11px] text-muted">{t('workout.timerHint')}</span>
      </div>

      {/* Exercise picker */}
      <div className="relative">
        <label htmlFor="workout-exercise-search" className="mb-1 block text-[12px] font-medium text-content">
          {t('workout.addExercise')}
        </label>
        <Input
          id="workout-exercise-search"
          value={query}
          autoComplete="off"
          placeholder={t('workout.searchExercises')}
          onChange={(e) => {
            setQuery(e.target.value)
            setSearchOpen(true)
          }}
          onFocus={() => setSearchOpen(true)}
        />
        {searchOpen && (
          <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-lg border border-line bg-surface shadow-lg">
            {results.map((exercise) => {
              const added = alreadyAddedNames.has(exercise.name.toLowerCase())
              return (
                <button
                  key={exercise.id}
                  type="button"
                  disabled={added}
                  onClick={() =>
                    addDraft({
                      exercise_id: exercise.id,
                      name: exercise.name,
                      muscle: exercise.muscle,
                      equipment: exercise.equipment,
                      sets: [emptySet()],
                    })
                  }
                  className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-surface-2 disabled:opacity-40"
                >
                  <span>
                    <span className="block text-[13px] font-medium text-content">{exercise.name}</span>
                    <span className="block text-[11px] text-muted">
                      {[muscleLabel(exercise.muscle), exercise.equipment].filter(Boolean).join(' · ')}
                      {exercise.last_used_at ? ` · ${exercise.last_used_at}` : ''}
                    </span>
                  </span>
                  {added && <span className="text-[11px] text-accent">✓</span>}
                </button>
              )
            })}
            {trimmedQuery && !alreadyAddedNames.has(trimmedQuery.toLowerCase()) && (
              <button
                type="button"
                onClick={() => addDraft({ name: trimmedQuery, sets: [emptySet()] })}
                className="block w-full px-3 py-2.5 text-left text-[13px] font-medium text-accent hover:bg-surface-2"
              >
                {t('workout.newExercise', { name: trimmedQuery })}
              </button>
            )}
            <button
              type="button"
              onClick={() => setSearchOpen(false)}
              className="block w-full border-t border-line px-3 py-2 text-left text-[12px] text-muted hover:bg-surface-2"
            >
              {t('common.cancel')}
            </button>
          </div>
        )}
      </div>

      {/* Draft exercises */}
      {drafts.map((draft, exerciseIndex) => (
        <div key={draft.key} className="rounded-lg border border-line bg-surface-2/60 p-3">
          <div className="mb-2 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-[14px] font-semibold text-content">
                {exerciseIndex + 1}. {draft.name}
              </p>
              {(draft.muscle || draft.equipment) && (
                <p className="text-[11px] text-muted">
                  {[muscleLabel(draft.muscle), draft.equipment].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => removeExercise(draft.key)}
              aria-label={`${t('workout.removeExercise')}: ${draft.name}`}
              className="tap rounded-md px-2 text-[12px] text-loss hover:bg-surface"
            >
              ✕
            </button>
          </div>

          <div className="flex flex-col gap-1.5" role="table" aria-label={draft.name}>
            {draft.sets.map((set, setIndex) => (
              <div key={setIndex} className="flex items-center gap-1.5" role="row">
                <span className="w-6 shrink-0 text-center text-[12px] font-medium text-muted">
                  {setIndex + 1}
                </span>
                <label className="sr-only" htmlFor={`${draft.key}-reps-${setIndex}`}>
                  {t('log.reps')} · {draft.name} set {setIndex + 1}
                </label>
                <Input
                  id={`${draft.key}-reps-${setIndex}`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  placeholder={t('log.reps')}
                  value={set.reps}
                  onChange={(e) => updateSet(draft.key, setIndex, 'reps', e.target.value)}
                  className="min-w-0 flex-1 px-2"
                />
                <label className="sr-only" htmlFor={`${draft.key}-weight-${setIndex}`}>
                  {t('log.weightKg')} · {draft.name} set {setIndex + 1}
                </label>
                <Input
                  id={`${draft.key}-weight-${setIndex}`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  placeholder="kg"
                  value={set.weight}
                  onChange={(e) => updateSet(draft.key, setIndex, 'weight', e.target.value)}
                  className="min-w-0 flex-1 px-2"
                />
                <Input
                  id={`${draft.key}-rpe-${setIndex}`}
                  aria-label={`${t('workout.rpe')} · ${draft.name} set ${setIndex + 1}`}
                  type="number"
                  inputMode="decimal"
                  min={1}
                  max={10}
                  placeholder="RPE"
                  value={set.rpe}
                  onChange={(e) => updateSet(draft.key, setIndex, 'rpe', e.target.value)}
                  className="min-w-0 w-[64px] shrink-0 px-2"
                />
                <button
                  type="button"
                  onClick={() => removeSet(draft.key, setIndex)}
                  aria-label={`${t('workout.removeSet')} ${setIndex + 1}`}
                  disabled={draft.sets.length <= 1}
                  className="tap shrink-0 rounded-md px-1.5 text-muted hover:text-loss disabled:opacity-30"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => addSet(draft.key)}>
              {t('workout.addSet')}
            </Button>
            <span className="text-[11px] text-muted">{t('workout.rest')}:</span>
            {REST_OPTIONS.map((seconds) => (
              <button
                key={seconds}
                type="button"
                onClick={() => startRest(seconds)}
                className="tap rounded-full border border-line bg-surface px-2.5 text-[12px] font-medium text-content hover:border-accent"
              >
                {seconds}s
              </button>
            ))}
          </div>
        </div>
      ))}

      <div>
        <label htmlFor="workout-note" className="mb-1 block text-[12px] font-medium text-content">
          {t('workout.note')}
        </label>
        <Input
          id="workout-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          autoComplete="off"
        />
      </div>

      {error && <Alert tone="danger">{error}</Alert>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-muted">
          {drafts.length} {t('exercises.title')} · {totals.sets} {t('log.sets')}
          {totals.volume > 0 ? ` · ${Math.round(totals.volume).toLocaleString('en-US')} kg` : ''}
        </p>
        <Button type="button" onClick={() => void handleSave()} loading={busy} disabled={busy}>
          {t('workout.saveWorkout')}
        </Button>
      </div>

      {/* Rest timer bar */}
      {restEndsAt != null && (
        <div className="sticky bottom-[calc(var(--bottom-nav-h,56px)+8px)] z-20 rounded-lg border border-accent/40 bg-surface px-3 py-2 shadow-lg md:bottom-3" role="status">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-content">
              {t('workout.restSeconds', { seconds: restLeft })}
            </span>
            <button
              type="button"
              onClick={() => setRestEndsAt(null)}
              className="tap rounded px-2 text-[12px] font-medium text-accent hover:underline"
            >
              {t('workout.skipRest')}
            </button>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full bg-accent transition-[width] duration-300"
              style={{ width: `${restTotal > 0 ? Math.max(0, Math.min(100, (restLeft / restTotal) * 100)) : 0}%` }}
            />
          </div>
        </div>
      )}
    </div>
  )
}
