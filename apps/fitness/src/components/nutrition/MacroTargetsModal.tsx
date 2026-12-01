import { useRef, useState } from 'react'
import { api } from '../../lib/api'
import { useModalFocus } from '../../lib/useModalFocus'
import { Button, Input } from '../ui'
import { useLocale } from '../../i18n'
import type { MacroTargets } from '../../lib/types'

type Props = {
  targets: MacroTargets | null
  onClose: () => void
  onSaved: (targets: MacroTargets) => void
}

function toInput(value: number | null | undefined) {
  return value == null ? '' : String(value)
}

export function MacroTargetsModal({ targets, onClose, onSaved }: Props) {
  const { t } = useLocale()
  const [calories, setCalories] = useState(toInput(targets?.calorie_target))
  const [protein, setProtein] = useState(toInput(targets?.protein_target_g))
  const [carbs, setCarbs] = useState(toInput(targets?.carbs_target_g))
  const [fat, setFat] = useState(toInput(targets?.fat_target_g))
  const [fiber, setFiber] = useState(toInput(targets?.fiber_target_g))
  const [water, setWater] = useState(toInput(targets?.water_target_ml))
  const [exercise, setExercise] = useState(toInput(targets?.exercise_target_min))
  
  // Staple lock
  const [roti, setRoti] = useState(toInput(targets?.staple_roti_count))
  const [rice, setRice] = useState(toInput(targets?.staple_rice_cups))
  const [other, setOther] = useState(toInput(targets?.staple_other_g))
  const [otherLabel, setOtherLabel] = useState(targets?.staple_other_label ?? '')
  
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<'macros' | 'staples' | 'additional'>('macros')
  const dialogRef = useRef<HTMLDivElement>(null)
  useModalFocus(true, dialogRef, onClose, busy)

  function parseTarget(raw: string, label: string, max: number): number | null {
    if (!raw.trim()) return null
    const value = Number(raw)
    if (!Number.isFinite(value) || value < 0 || value > max) {
      throw new Error(`${label} must be between 0 and ${max.toLocaleString('en-US')}.`)
    }
    return value
  }

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const saved = await api.put<{ targets: MacroTargets }>('/fitness/targets', {
        calorie_target: parseTarget(calories, 'Calories', 20_000),
        protein_target_g: parseTarget(protein, 'Protein', 1_000),
        carbs_target_g: parseTarget(carbs, 'Carbs', 1_000),
        fat_target_g: parseTarget(fat, 'Fat', 1_000),
        fiber_target_g: parseTarget(fiber, 'Fibre', 200),
        water_target_ml: parseTarget(water, 'Water', 10_000),
        exercise_target_min: parseTarget(exercise, 'Exercise', 10_000),
        staple_roti_count: parseTarget(roti, 'Roti count', 20),
        staple_rice_cups: parseTarget(rice, 'Rice cups', 10),
        staple_other_g: parseTarget(other, 'Other staple', 2_000),
        staple_other_label: otherLabel.trim() || null,
      })
      onSaved(saved.targets)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your targets.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="macro-targets-title"
        tabIndex={-1}
        className="w-full max-w-md rounded-t-2xl border border-line bg-surface p-5 shadow-xl sm:rounded-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="macro-targets-title" className="text-lg font-semibold">
          {t('targets.title')}
        </h2>
        <p className="mt-1 text-[13px] text-muted">
          {t('targets.body')}
        </p>

        {/* Tab Navigation */}
        <div className="mt-4 flex gap-1 bg-surface-2 rounded-lg p-1" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'macros'}
            onClick={() => setActiveTab('macros')}
            className={`flex-1 py-2 px-3 text-center text-[13px] font-medium rounded-md transition-colors ${
              activeTab === 'macros' ? 'bg-surface text-content' : 'text-muted hover:text-content'
            }`}
          >
            {t('macro.calories')} / {t('macro.protein')} / {t('macro.carbs')} / {t('macro.fat')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'staples'}
            onClick={() => setActiveTab('staples')}
            className={`flex-1 py-2 px-3 text-center text-[13px] font-medium rounded-md transition-colors ${
              activeTab === 'staples' ? 'bg-surface text-content' : 'text-muted hover:text-content'
            }`}
          >
            {t('staple.title')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'additional'}
            onClick={() => setActiveTab('additional')}
            className={`flex-1 py-2 px-3 text-center text-[13px] font-medium rounded-md transition-colors ${
              activeTab === 'additional' ? 'bg-surface text-content' : 'text-muted hover:text-content'
            }`}
          >
            {t('macro.additionalTargets')}
          </button>
        </div>

        {/* Macros Tab */}
        {activeTab === 'macros' && (
          <div className="mt-4 space-y-3">
            <div>
              <label htmlFor="target-calories" className="block text-[12px] font-medium">
                {t('macro.calories')} (kcal)
              </label>
              <Input
                id="target-calories"
                type="number"
                inputMode="numeric"
                min={0}
                className="mt-1"
                value={calories}
                onChange={(event) => {
                  setCalories(event.target.value)
                  setError(null)
                }}
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor="target-protein" className="block text-[12px] font-medium">
                  {t('macro.protein')} (g)
                </label>
                <Input
                  id="target-protein"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  className="mt-1"
                  value={protein}
                  onChange={(event) => {
                    setProtein(event.target.value)
                    setError(null)
                  }}
                />
              </div>
              <div>
                <label htmlFor="target-carbs" className="block text-[12px] font-medium">
                  {t('macro.carbs')} (g)
                </label>
                <Input
                  id="target-carbs"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  className="mt-1"
                  value={carbs}
                  onChange={(event) => {
                    setCarbs(event.target.value)
                    setError(null)
                  }}
                />
              </div>
              <div>
                <label htmlFor="target-fat" className="block text-[12px] font-medium">
                  {t('macro.fat')} (g)
                </label>
                <Input
                  id="target-fat"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  className="mt-1"
                  value={fat}
                  onChange={(event) => {
                    setFat(event.target.value)
                    setError(null)
                  }}
                />
              </div>
            </div>
          </div>
        )}

        {/* Staples Tab */}
        {activeTab === 'staples' && (
          <div className="mt-4 space-y-3">
            <p className="text-[13px] text-muted">{t('staple.subtitle')}</p>
            
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="target-roti" className="block text-[12px] font-medium">
                  {t('staple.roti')}
                </label>
                <Input
                  id="target-roti"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={20}
                  className="mt-1"
                  value={roti}
                  onChange={(event) => { setRoti(event.target.value); setError(null); }}
                />
              </div>
              <div>
                <label htmlFor="target-rice" className="block text-[12px] font-medium">
                  {t('staple.rice')}
                </label>
                <Input
                  id="target-rice"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={10}
                  step={0.25}
                  className="mt-1"
                  value={rice}
                  onChange={(event) => { setRice(event.target.value); setError(null); }}
                />
              </div>
            </div>
            
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="target-other" className="block text-[12px] font-medium">
                  {t('staple.other')} (g)
                </label>
                <Input
                  id="target-other"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={2000}
                  className="mt-1"
                  value={other}
                  onChange={(event) => { setOther(event.target.value); setError(null); }}
                />
              </div>
              <div>
                <label htmlFor="target-other-label" className="block text-[12px] font-medium">
                  {t('staple.other')} label
                </label>
                <Input
                  id="target-other-label"
                  type="text"
                  className="mt-1"
                  placeholder="e.g., idli, dosa, thepla"
                  value={otherLabel}
                  onChange={(event) => { setOtherLabel(event.target.value); setError(null); }}
                />
              </div>
            </div>

            <p className="text-[11px] text-muted">{t('staple.example')}</p>
            
            {(roti && Number(roti) > 0) || (rice && Number(rice) > 0) || (other && Number(other) > 0) ? (
              <div className="mt-3 p-3 rounded-lg bg-gain/10 border border-gain/30 text-gain text-[12px]">
                ✓ {t('staple.locked')}
              </div>
            ) : (
              <div className="mt-3 p-3 rounded-lg bg-muted/10 border border-line text-muted text-[12px]">
                {t('staple.portionLocked')}
              </div>
            )}
          </div>
        )}

        {/* Additional Targets Tab */}
        {activeTab === 'additional' && (
          <div className="mt-4 space-y-3">
            <p className="text-[13px] text-muted">{t('macro.additionalTargets')}</p>
            
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="target-fiber" className="block text-[12px] font-medium">
                  {t('macro.fibre')} (g/day)
                </label>
                <Input
                  id="target-fiber"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={200}
                  className="mt-1"
                  value={fiber}
                  onChange={(event) => { setFiber(event.target.value); setError(null); }}
                />
              </div>
              <div>
                <label htmlFor="target-water" className="block text-[12px] font-medium">
                  {t('macro.water')} (ml/day)
                </label>
                <Input
                  id="target-water"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={10000}
                  className="mt-1"
                  value={water}
                  onChange={(event) => { setWater(event.target.value); setError(null); }}
                />
              </div>
            </div>
            
            <div>
              <label htmlFor="target-exercise" className="block text-[12px] font-medium">
                {t('macro.exercise')} (min/week)
              </label>
              <Input
                id="target-exercise"
                type="number"
                inputMode="numeric"
                min={0}
                max={10000}
                className="mt-1"
                value={exercise}
                onChange={(event) => { setExercise(event.target.value); setError(null); }}
              />
            </div>

            {(fiber && Number(fiber) > 0) || (water && Number(water) > 0) || (exercise && Number(exercise) > 0) ? (
              <div className="mt-3 p-3 rounded-lg bg-gain/10 border border-gain/30 text-gain text-[12px]">
                ✓ {t('macro.additionalTargets')} {t('staple.locked')}
              </div>
            ) : (
              <div className="mt-3 p-3 rounded-lg bg-muted/10 border border-line text-muted text-[12px]">
                {t('macro.noAdditionalTargets')}
              </div>
            )}
          </div>
        )}

        {error && <p className="mt-3 text-[12px] text-loss">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void save()} loading={busy}>
            {t('targets.title')}
          </Button>
        </div>
      </div>
    </div>
  )
}
