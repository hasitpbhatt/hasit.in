import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, api } from '../lib/api'
import { EQUIPMENT_OPTIONS, MUSCLE_GROUPS, formatKg, formatVolume, muscleLabel } from '../lib/exercises'
import type { Exercise, ExerciseStats, Routine, WorkoutStats } from '../lib/types'
import { useLocale } from '../i18n'
import { Alert, EmptyState, Skeleton } from '../components/feedback'
import { Button, Card, Input, Select } from '../components/ui'

type RoutineDraftItem = {
  key: string
  exercise_id: string
  name: string
  target_sets: string
  target_reps: string
}

function newKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export default function Exercises() {
  const { t } = useLocale()
  const [loading, setLoading] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [stats, setStats] = useState<WorkoutStats | null>(null)
  const [library, setLibrary] = useState<Exercise[]>([])
  const [routines, setRoutines] = useState<Routine[]>([])
  const [query, setQuery] = useState('')
  const [muscle, setMuscle] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ExerciseStats | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const [newName, setNewName] = useState('')
  const [newMuscle, setNewMuscle] = useState<string>('other')
  const [newEquipment, setNewEquipment] = useState<string>('none')
  const [creatingExercise, setCreatingExercise] = useState(false)

  const [routineName, setRoutineName] = useState('')
  const [routineItems, setRoutineItems] = useState<RoutineDraftItem[]>([])
  const [routineQuery, setRoutineQuery] = useState('')
  const [routineResults, setRoutineResults] = useState<Exercise[]>([])
  const [savingRoutine, setSavingRoutine] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const isUnavailable = (err: unknown) =>
    err instanceof ApiError && (err.code === 'workouts_unavailable' || err.status === 503)

  const loadLibrary = useCallback(async (q: string, muscleFilter: string) => {
    const params = new URLSearchParams({ limit: '100' })
    if (q.trim()) params.set('q', q.trim())
    if (muscleFilter) params.set('muscle', muscleFilter)
    const data = await api.get<{ exercises: Exercise[] }>(`/fitness/exercises?${params.toString()}`)
    setLibrary(data.exercises)
  }, [])

  const loadAll = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    setUnavailable(false)
    try {
      const [statsData, routinesData] = await Promise.all([
        api.get<WorkoutStats>('/fitness/workouts/stats?days=28'),
        api.get<{ routines: Routine[] }>('/fitness/routines'),
      ])
      setStats(statsData)
      setRoutines(routinesData.routines)
      await loadLibrary(query, muscle)
    } catch (err) {
      if (isUnavailable(err)) setUnavailable(true)
      else setLoadError(true)
    } finally {
      setLoading(false)
    }
    // query/muscle are read at call time for the initial load; the search
    // effect below owns subsequent library refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadLibrary])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  // Debounced library search/filter.
  useEffect(() => {
    if (loading) return
    let cancelled = false
    const handle = window.setTimeout(() => {
      loadLibrary(query, muscle).catch((err) => {
        if (cancelled) return
        if (isUnavailable(err)) setUnavailable(true)
        else setLoadError(true)
      })
    }, 300)
    return () => {
      cancelled = true
      window.clearTimeout(handle)
    }
  }, [query, muscle, loading, loadLibrary])

  // Monotonic token so a slow response for an earlier selection cannot
  // overwrite the detail of a newer one.
  const detailRequestRef = useRef(0)

  const selectExercise = async (id: string) => {
    const requestId = ++detailRequestRef.current
    setSelectedId(id)
    setDetail(null)
    setDetailLoading(true)
    try {
      const data = await api.get<ExerciseStats>(`/fitness/exercises/${id}/stats`)
      if (detailRequestRef.current !== requestId) return
      setDetail(data)
    } catch (err) {
      if (detailRequestRef.current !== requestId) return
      if (isUnavailable(err)) setUnavailable(true)
      else setFormError(err instanceof ApiError ? err.message : t('exercises.loadError'))
    } finally {
      if (detailRequestRef.current === requestId) setDetailLoading(false)
    }
  }

  useEffect(() => {
    if (!selectedId || detail || detailLoading) return
    void selectExercise(selectedId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId])

  const createExercise = async () => {
    const name = newName.trim()
    if (!name) return
    setCreatingExercise(true)
    setFormError(null)
    try {
      const data = await api.post<{ exercise: Exercise }>('/fitness/exercises', {
        name,
        muscle: newMuscle,
        equipment: newEquipment,
      })
      setNewName('')
      await loadLibrary(query, muscle)
      void selectExercise(data.exercise.id)
    } catch (err) {
      setFormError(
        isUnavailable(err)
          ? t('exercises.unavailable')
          : err instanceof ApiError
            ? err.message
            : t('exercises.loadError'),
      )
    } finally {
      setCreatingExercise(false)
    }
  }

  // Routine builder search.
  useEffect(() => {
    let cancelled = false
    const handle = window.setTimeout(() => {
      api
        .get<{ exercises: Exercise[] }>(`/fitness/exercises?q=${encodeURIComponent(routineQuery.trim())}&limit=8`)
        .then((data) => {
          if (!cancelled) setRoutineResults(data.exercises)
        })
        .catch(() => {
          if (!cancelled) setRoutineResults([])
        })
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(handle)
    }
  }, [routineQuery])

  const addRoutineItem = (exercise: Exercise) => {
    setRoutineItems((prev) => {
      if (prev.some((i) => i.exercise_id === exercise.id)) return prev
      return [...prev, { key: newKey(), exercise_id: exercise.id, name: exercise.name, target_sets: '3', target_reps: '8' }]
    })
    setRoutineQuery('')
  }

  const saveRoutine = async () => {
    setFormError(null)
    const name = routineName.trim()
    if (!name) {
      setFormError(t('exercises.routineName'))
      return
    }
    if (routineItems.length === 0) {
      setFormError(t('exercises.pickExerciseFirst'))
      return
    }
    const items = routineItems.map((item) => ({
      exercise_id: item.exercise_id,
      target_sets: item.target_sets.trim() ? Number(item.target_sets) : null,
      target_reps: item.target_reps.trim() ? Number(item.target_reps) : null,
    }))
    if (items.some((i) => (i.target_sets != null && (!Number.isInteger(i.target_sets) || i.target_sets < 0)) || (i.target_reps != null && (!Number.isInteger(i.target_reps) || i.target_reps < 0)))) {
      setFormError(t('workout.checkNumbers'))
      return
    }
    setSavingRoutine(true)
    try {
      await api.post('/fitness/routines', { name, items })
      setRoutineName('')
      setRoutineItems([])
      const data = await api.get<{ routines: Routine[] }>('/fitness/routines')
      setRoutines(data.routines)
    } catch (err) {
      setFormError(isUnavailable(err) ? t('exercises.unavailable') : err instanceof ApiError ? err.message : t('exercises.loadError'))
    } finally {
      setSavingRoutine(false)
    }
  }

  const deleteRoutine = async (routine: Routine) => {
    if (!window.confirm(t('exercises.deleteRoutine'))) return
    try {
      await api.del(`/fitness/routines/${routine.id}`)
      setRoutines((prev) => prev.filter((r) => r.id !== routine.id))
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : t('exercises.loadError'))
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-4" role="status" aria-label="Loading">
        <Skeleton className="h-28 w-full" label={t('exercises.title')} />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  if (unavailable) {
    return (
      <Card className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-lg font-semibold text-content">{t('exercises.title')}</h1>
        <p className="mt-2 text-[13px] text-muted">{t('exercises.unavailable')}</p>
        <Link to="/log?type=workout" className="btn-primary mt-4 inline-flex">
          {t('log.quickLog')}
        </Link>
</Card>
    )
  }

  if (loadError) {
    return (
      <div className="flex flex-col gap-4">
        <Alert tone="danger">{t('exercises.loadError')}</Alert>
        <div>
          <Button variant="secondary" onClick={() => void loadAll()}>
            {t('exercises.retry')}
          </Button>
        </div>
      </div>
    )
  }

  const statCards = [
    { label: t('exercises.sessions28'), value: String(stats?.totals.sessions ?? 0) },
    { label: t('exercises.sets28'), value: String(stats?.totals.sets ?? 0) },
    { label: t('exercises.volume28'), value: formatVolume(stats?.totals.volume_kg ?? 0) },
  ]

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-lg font-semibold text-content">{t('exercises.title')}</h1>
        <p className="mt-0.5 text-[13px] text-muted">{t('exercises.subtitle')}</p>
      </div>

      {formError && <Alert tone="danger">{formError}</Alert>}

      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {statCards.map((card) => (
          <Card key={card.label} className="p-3 text-center sm:p-4">
            <p className="num text-lg font-bold text-content sm:text-2xl">{card.value}</p>
            <p className="mt-0.5 text-[11px] text-muted">{card.label}</p>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Library */}
        <Card>
          <div className="border-b border-line px-4 py-3">
            <h2 className="font-semibold text-content">{t('exercises.library')}</h2>
          </div>
          <div className="flex flex-col gap-2 border-b border-line px-4 py-3">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('exercises.search')}
              aria-label={t('exercises.search')}
              autoComplete="off"
            />
            <div className="scroll-x scroll-x-pad min-w-0">
              <button
                type="button"
                onClick={() => setMuscle('')}
                aria-pressed={muscle === ''}
                className={`tap mr-1.5 rounded-full border px-2.5 py-1.5 text-[12px] font-medium ${
                  muscle === '' ? 'border-accent bg-accent/10 text-accent' : 'border-line text-muted'
                }`}
              >
                {t('exercises.allMuscles')}
              </button>
              {MUSCLE_GROUPS.map((group) => (
                <button
                  key={group}
                  type="button"
                  onClick={() => setMuscle(muscle === group ? '' : group)}
                  aria-pressed={muscle === group}
                  className={`tap mr-1.5 rounded-full border px-2.5 py-1.5 text-[12px] font-medium ${
                    muscle === group ? 'border-accent bg-accent/10 text-accent' : 'border-line text-muted'
                  }`}
                >
                  {muscleLabel(group)}
                </button>
              ))}
            </div>
          </div>

          {library.length === 0 ? (
            <EmptyState icon="search" title={t('exercises.emptyLibrary')} description="" />
          ) : (
            <ul className="flex max-h-[420px] flex-col divide-y divide-line overflow-y-auto">
              {library.map((exercise) => (
                <li key={exercise.id}>
                  <button
                    type="button"
                    onClick={() => void selectExercise(exercise.id)}
                    aria-pressed={selectedId === exercise.id}
                    className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left hover:bg-surface-2 ${
                      selectedId === exercise.id ? 'bg-accent/10' : ''
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-content">
                        {exercise.name}
                        {exercise.is_custom && (
                          <span className="ml-2 rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted">
                            {t('exercises.custom')}
                          </span>
                        )}
                      </span>
                      <span className="block text-[11px] text-muted">
                        {[muscleLabel(exercise.muscle), exercise.equipment].filter(Boolean).join(' · ')}
                        {' · '}
                        {exercise.last_used_at
                          ? t('exercises.lastUsed', { date: exercise.last_used_at })
                          : t('exercises.neverUsed')}
                      </span>
                    </span>
                    {exercise.session_count != null && exercise.session_count > 0 && (
                      <span className="num shrink-0 text-[12px] text-muted">{exercise.session_count}×</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="border-t border-line px-4 py-3">
            <p className="mb-2 text-[13px] font-medium text-content">{t('exercises.createExercise')}</p>
            <div className="flex flex-col gap-2">
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t('exercises.exerciseName')}
                aria-label={t('exercises.exerciseName')}
                autoComplete="off"
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="sr-only" htmlFor="new-exercise-muscle">{t('exercises.muscle')}</label>
                <Select
                  id="new-exercise-muscle"
                  value={newMuscle}
                  onChange={(value) => setNewMuscle(value)}
                  options={MUSCLE_GROUPS.map((g) => ({ value: g, label: muscleLabel(g) }))}
                />
                <label className="sr-only" htmlFor="new-exercise-equipment">{t('exercises.equipment')}</label>
                <Select
                  id="new-exercise-equipment"
                  value={newEquipment}
                  onChange={(value) => setNewEquipment(value)}
                  options={EQUIPMENT_OPTIONS.map((g) => ({ value: g, label: g }))}
                />
              </div>
              <Button variant="secondary" size="sm" onClick={() => void createExercise()} loading={creatingExercise} disabled={!newName.trim()}>
                {t('exercises.addExercise')}
              </Button>
            </div>
          </div>
        </Card>

        {/* Detail / PRs */}
        <Card>
          <div className="border-b border-line px-4 py-3">
            <h2 className="font-semibold text-content">
              {detail ? detail.exercise.name : t('exercises.prs')}
            </h2>
          </div>
          {detailLoading ? (
            <div className="flex flex-col gap-2 p-4" role="status" aria-label="Loading">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : !detail ? (
            <EmptyState icon="dumbbell" title={t('exercises.noHistory')} description="" />
          ) : (
            <div className="flex flex-col gap-4 px-4 py-3">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-surface-2 px-2 py-2">
                  <p className="num text-[15px] font-bold text-content">{formatKg(detail.prs.max_weight)}</p>
                  <p className="text-[10px] leading-tight text-muted">{t('exercises.maxWeight')}</p>
                </div>
                <div className="rounded-lg bg-surface-2 px-2 py-2">
                  <p className="num text-[15px] font-bold text-content">{formatKg(detail.prs.best_est_1rm)}</p>
                  <p className="text-[10px] leading-tight text-muted">{t('exercises.bestEst1rm')}</p>
                </div>
                <div className="rounded-lg bg-surface-2 px-2 py-2">
                  <p className="num text-[15px] font-bold text-content">{formatVolume(detail.prs.best_session_volume_kg)}</p>
                  <p className="text-[10px] leading-tight text-muted">{t('exercises.bestVolume')}</p>
                </div>
              </div>
              <p className="text-[12px] text-muted">
                {detail.prs.total_sessions} · {detail.prs.total_sets} {t('log.sets')}
                {detail.prs.last_date ? ` · ${t('exercises.lastUsed', { date: detail.prs.last_date })}` : ''}
              </p>
              <div>
                <h3 className="mb-1.5 text-[13px] font-semibold text-content">{t('exercises.history')}</h3>
                {detail.history.length === 0 ? (
                  <p className="text-[12px] text-muted">{t('exercises.noHistory')}</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-line">
                    {detail.history.map((entry) => (
                      <li key={entry.session_id} className="py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-medium text-content">{entry.date}</span>
                          <span className="num text-[12px] text-muted">
                            {formatKg(entry.top_weight)} · {formatVolume(entry.volume_kg)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[12px] text-muted">
                          {entry.sets
                            .map((s) => (s.reps != null ? `${s.reps}${s.weight != null ? `×${s.weight}` : ''}` : formatKg(s.weight)))
                            .join(', ')}
                          {entry.est_1rm != null ? ` · est. 1RM ${formatKg(entry.est_1rm)}` : ''}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <Link
                to="/log?type=workout&builder=1"
                className="btn-secondary inline-flex self-start"
              >
                {t('log.buildWorkout')}
              </Link>
            </div>
          )}
        </Card>
      </div>

      {/* Routines */}
      <Card>
        <div className="border-b border-line px-4 py-3">
          <h2 className="font-semibold text-content">{t('exercises.routines')}</h2>
        </div>
        <ul className="flex flex-col divide-y divide-line">
          {routines.map((routine) => (
            <li key={routine.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-content">
                  {routine.name}
                  {routine.is_custom && (
                    <span className="ml-2 rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted">
                      {t('exercises.custom')}
                    </span>
                  )}
                </p>
                <p className="truncate text-[12px] text-muted">
                  {routine.items
                    .map((i) => `${i.name}${i.target_sets ? ` ${i.target_sets}×${i.target_reps ?? ''}` : ''}`)
                    .join(' · ')}
                </p>
              </div>
              <Link
                to={`/log?type=workout&builder=1&routine=${encodeURIComponent(routine.id)}`}
                className="btn-primary btn-sm inline-flex"
              >
                {t('exercises.startRoutine')}
              </Link>
              {routine.is_custom && (
                <button
                  type="button"
                  onClick={() => void deleteRoutine(routine)}
                  className="tap rounded px-2 text-[12px] font-medium text-loss hover:underline"
                >
                  {t('exercises.deleteRoutine')}
                </button>
              )}
            </li>
          ))}
        </ul>

        <div className="border-t border-line px-4 py-3">
          <p className="mb-2 text-[13px] font-medium text-content">{t('exercises.createRoutine')}</p>
          <div className="flex flex-col gap-2">
            <Input
              value={routineName}
              onChange={(e) => setRoutineName(e.target.value)}
              placeholder={t('exercises.routineName')}
              aria-label={t('exercises.routineName')}
              autoComplete="off"
            />
            <Input
              value={routineQuery}
              onChange={(e) => setRoutineQuery(e.target.value)}
              placeholder={t('exercises.search')}
              aria-label={t('exercises.search')}
              autoComplete="off"
            />
            {routineQuery.trim() && (
              <div className="flex flex-col rounded-lg border border-line">
                {routineResults.map((exercise) => (
                  <button
                    key={exercise.id}
                    type="button"
                    onClick={() => addRoutineItem(exercise)}
                    className="px-3 py-2 text-left text-[13px] text-content hover:bg-surface-2"
                  >
                    {exercise.name}
                    <span className="text-muted"> · {muscleLabel(exercise.muscle)}</span>
                  </button>
                ))}
                {routineResults.length === 0 && (
                  <p className="px-3 py-2 text-[12px] text-muted">{t('exercises.emptyLibrary')}</p>
                )}
              </div>
            )}
            {routineItems.map((item, index) => (
              <div key={item.key} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[13px] text-content">{item.name}</span>
                <Input
                  aria-label={`${t('exercises.targetSets')} ${item.name}`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={item.target_sets}
                  onChange={(e) =>
                    setRoutineItems((prev) => prev.map((i, ix) => (ix === index ? { ...i, target_sets: e.target.value } : i)))
                  }
                  className="w-[70px] shrink-0 px-2"
                  placeholder={t('exercises.targetSets')}
                />
                <span className="text-muted">×</span>
                <Input
                  aria-label={`${t('exercises.targetReps')} ${item.name}`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={item.target_reps}
                  onChange={(e) =>
                    setRoutineItems((prev) => prev.map((i, ix) => (ix === index ? { ...i, target_reps: e.target.value } : i)))
                  }
                  className="w-[70px] shrink-0 px-2"
                  placeholder={t('exercises.targetReps')}
                />
                <button
                  type="button"
                  aria-label={t('workout.removeExercise')}
                  onClick={() => setRoutineItems((prev) => prev.filter((_, ix) => ix !== index))}
                  className="tap shrink-0 rounded px-1.5 text-loss"
                >
                  ✕
                </button>
              </div>
            ))}
            <Button variant="secondary" size="sm" onClick={() => void saveRoutine()} loading={savingRoutine} className="self-start">
              {t('exercises.saveRoutine')}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  )
}
