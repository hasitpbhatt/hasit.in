import { useState } from 'react'
import { Button, Card, Input, Select } from '../ui'
import { Icon } from '../icons'
import { useLocale } from '../../i18n'
import type { TranslationKey } from '../../i18n/en'

type ShiftType = 'day' | 'night' | 'rotating'

const DEFAULT_DAY_MEALS = {
  wake: '07:00',
  breakfast: '08:00',
  preWorkout: '10:00',
  lunch: '13:00',
  snack: '16:00',
  postWorkout: '18:00',
  dinner: '20:00',
  sleep: '22:00',
}

const DEFAULT_NIGHT_MEALS = {
  wake: '19:00',
  breakfast: '20:00',  // First meal after waking
  preWorkout: '22:00',
  lunch: '01:00',      // Main meal during shift
  snack: '04:00',
  postWorkout: '06:00',
  dinner: '07:00',     // Light meal before sleep
  sleep: '09:00',
}

type MealTimes = {
  wake: string
  breakfast: string
  preWorkout: string
  lunch: string
  snack: string
  postWorkout: string
  dinner: string
  sleep: string
}

export function ShiftTiming({ onClose }: { onClose: () => void }) {
  const { t } = useLocale()
  const [shiftType, setShiftType] = useState<ShiftType>('day')
  const [customTimes, setCustomTimes] = useState<MealTimes>(DEFAULT_DAY_MEALS)
  const [showCustom, setShowCustom] = useState(false)

  const currentTimes = showCustom ? customTimes : (shiftType === 'day' ? DEFAULT_DAY_MEALS : DEFAULT_NIGHT_MEALS)

  const handleTimeChange = (key: keyof MealTimes, value: string) => {
    setCustomTimes((prev) => ({ ...prev, [key]: value }))
    setShowCustom(true)
  }

  const handleShiftTypeChange = (type: ShiftType) => {
    setShiftType(type)
    if (!showCustom) {
      setCustomTimes(type === 'day' ? DEFAULT_DAY_MEALS : DEFAULT_NIGHT_MEALS)
    }
  }

  const handleApplyToPlan = () => {
    // This would integrate with the meal plan API
    // For now, just show a message with the adjusted times
    const times = showCustom ? customTimes : (shiftType === 'day' ? DEFAULT_DAY_MEALS : DEFAULT_NIGHT_MEALS)
    alert(`${t('shift.applyToPlan')}: ${shiftType === 'night' ? t('shift.flipped') : 'Day shift schedule applied'}`)
    onClose()
  }

  const mealLabels: { key: keyof MealTimes; label: TranslationKey }[] = [
    { key: 'wake', label: 'shift.wakeTime' },
    { key: 'breakfast', label: 'shift.breakfast' },
    { key: 'preWorkout', label: 'shift.preWorkout' },
    { key: 'lunch', label: 'shift.lunch' },
    { key: 'snack', label: 'shift.snack' },
    { key: 'postWorkout', label: 'shift.postWorkout' },
    { key: 'dinner', label: 'shift.dinner' },
    { key: 'sleep', label: 'shift.sleepTime' },
  ]

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shift-timing-title"
        tabIndex={-1}
        className="w-full max-w-md max-h-[90vh] rounded-t-2xl border border-line bg-surface p-5 shadow-xl sm:rounded-xl overflow-y-auto sm:max-h-[80vh]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 id="shift-timing-title" className="text-lg font-semibold">
            {t('shift.title')}
          </h2>
          <Button variant="ghost" size="sm" onClick={onClose}>
            <Icon name="close" size={20} />
          </Button>
        </div>

        <p className="text-[13px] text-muted mb-4">{t('shift.subtitle')}</p>

        {/* Shift Type Selector */}
        <div className="mb-4">
          <label className="block text-[12px] font-medium mb-2">{t('shift.type')}</label>
          <div className="flex gap-2">
            {(['day', 'night', 'rotating'] as ShiftType[]).map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => handleShiftTypeChange(type)}
                className={`flex-1 py-2 px-3 rounded-lg text-[13px] font-medium transition-colors ${
                  shiftType === type
                    ? 'bg-accent text-accent-fg'
                    : 'bg-surface border border-line text-content hover:bg-surface-2'
                }`}
              >
                {t(`shift.${type}`)}
              </button>
            ))}
          </div>
        </div>

        {/* Meal Times */}
        <div className="space-y-2 mb-4 max-h-[50vh] overflow-y-auto pr-2">
          {mealLabels.map(({ key, label }) => (
            <div key={key} className="flex items-center gap-3 p-3 bg-surface-2 rounded-lg border border-line">
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-medium text-content">{t(label)}</p>
                <p className="text-[11px] text-muted">
                  {showCustom ? t('shift.custom') : shiftType === 'day' ? 'Default day' : 'Default night'}
                </p>
              </div>
              <Input
                type="time"
                className="w-28"
                value={currentTimes[key]}
                onChange={(e) => handleTimeChange(key, e.target.value)}
              />
            </div>
          ))}
        </div>

        {showCustom && (
          <div className="mb-4 p-3 rounded-lg bg-accent/10 border border-accent/30 text-accent text-[12px]">
            {t('shift.custom')} - {t('shift.mealTimes')} {t('shift.custom')}
          </div>
        )}

        {shiftType === 'night' && !showCustom && (
          <div className="mb-4 p-3 rounded-lg bg-warn/10 border border-warn/30 text-warn text-[12px]">
            <Icon name="info" size={16} className="inline-block mr-1" />
            {t('shift.flipped')}
          </div>
        )}

        <Button className="w-full" onClick={handleApplyToPlan}>
          {t('shift.applyToPlan')}
        </Button>
      </div>
    </div>
  )
}
