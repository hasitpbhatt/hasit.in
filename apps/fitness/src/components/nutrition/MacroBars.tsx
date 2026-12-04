import { useEffect, useRef, useState } from 'react'
import { Button, Card } from '../ui'
import { Icon } from '../icons'
import { useLocale } from '../../i18n'
import type { MacroTargets, MacroTotals } from '../../lib/types'
import type { TranslationKey } from '../../i18n/en'

type Props = {
  totals: MacroTotals
  targets: MacroTargets | null
  onEditTargets: () => void
}

const ROWS: {
  key: keyof MacroTotals
  targetKey: keyof MacroTargets
  labelKey: TranslationKey
  unit: string
  bar: string
}[] = [
  { key: 'calories', targetKey: 'calorie_target', labelKey: 'macro.calories', unit: 'kcal', bar: 'bg-accent' },
  { key: 'protein_g', targetKey: 'protein_target_g', labelKey: 'macro.protein', unit: 'g', bar: 'bg-gain' },
  { key: 'carbs_g', targetKey: 'carbs_target_g', labelKey: 'macro.carbs', unit: 'g', bar: 'bg-warn' },
  { key: 'fat_g', targetKey: 'fat_target_g', labelKey: 'macro.fat', unit: 'g', bar: 'bg-loss' },
]

function formatValue(value: number, unit: string) {
  return `${Math.round(value).toLocaleString('en-US')}${unit === 'kcal' ? ` ${unit}` : unit}`
}

export function MacroBars({ totals, targets, onEditTargets }: Props) {
  const { t } = useLocale()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const hasTargets = targets !== null && ROWS.some((row) => {
    const target = targets[row.targetKey]
    return target != null && Number(target) > 0
  })

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
      }
    }
    if (menuOpen) {
      document.addEventListener('mousedown', handleClickOutside)
      document.addEventListener('keydown', handleKeyDown)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuOpen])
  const fiber = targets?.fiber_target_g ?? null
  const water = targets?.water_target_ml ?? null
  const exercise = targets?.exercise_target_min ?? null

  return (
    <Card>
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div>
          <h2 className="font-semibold text-content">{t('dash.nutritionToday')}</h2>
          <p className="text-[12px] text-muted">
            {hasTargets ? t('dash.progressAgainstTargets') : t('dash.setTargetsHint')}
          </p>
        </div>
        <div className="relative" ref={menuRef}>
          <Button variant="secondary" size="sm" onClick={() => setMenuOpen(!menuOpen)}>
            <Icon name="more-horizontal" size={18} />
          </Button>
          {menuOpen && (
            <div
              className="absolute right-0 top-full mt-1 min-w-[200px] rounded-lg border border-line bg-surface shadow-lg py-1 z-10"
              role="menu"
            >
              <button
                type="button"
                onClick={() => { onEditTargets(); setMenuOpen(false); }}
                className="w-full px-3 py-2 text-left text-[13px] text-content hover:bg-surface-2"
                role="menuitem"
              >
                {hasTargets ? t('dash.editTargets') : t('dash.setTargets')}
              </button>
              <div className="border-t border-line my-1" />
              <div className="px-3 py-1">
                <p className="text-[11px] uppercase tracking-wide text-muted mb-1">{t('macro.additionalTargets')}</p>
                {fiber != null && fiber > 0 && (
                  <div className="flex items-center justify-between px-2 py-1.5">
                    <span className="text-[13px] text-muted">{t('macro.fibre')}</span>
                    <span className="num font-medium text-content">{fiber} g {t('macro.perDay')}</span>
                  </div>
                )}
                {water != null && water > 0 && (
                  <div className="flex items-center justify-between px-2 py-1.5">
                    <span className="text-[13px] text-muted">{t('macro.water')}</span>
                    <span className="num font-medium text-content">{water.toLocaleString('en-US')} ml {t('macro.perDay')}</span>
                  </div>
                )}
                {exercise != null && exercise > 0 && (
                  <div className="flex items-center justify-between px-2 py-1.5">
                    <span className="text-[13px] text-muted">{t('macro.exercise')}</span>
                    <span className="num font-medium text-content">{exercise} min {t('macro.perWeek')}</span>
                  </div>
                )}
                {(fiber == null || fiber === 0) && (water == null || water === 0) && (exercise == null || exercise === 0) && (
                  <p className="text-[13px] text-muted px-2 py-1">{t('macro.noAdditionalTargets')}</p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="grid gap-4 px-4 pb-4 sm:grid-cols-2">
        {ROWS.map((row) => {
          const value = totals[row.key]
          const target = targets?.[row.targetKey] ?? null
          const targetNum = target != null ? Number(target) : null
          const percent = targetNum != null && targetNum > 0 ? Math.round((value / targetNum) * 100) : null
          return (
            <div key={row.key}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[12px] font-medium text-content">{t(row.labelKey)}</span>
                <span className="num text-[12px] text-muted">
                  {formatValue(value, row.unit)}
                  {targetNum != null && <span className="text-muted"> / {formatValue(targetNum, row.unit)}</span>}
                </span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2">
                {targetNum != null && targetNum > 0 ? (
                  <div
                    className={`h-full rounded-full transition-[width] ${row.bar}`}
                    style={{ width: `${Math.min(100, percent ?? 0)}%` }}
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.min(100, percent ?? 0)}
                    aria-label={t('macro.progressLabel', { label: t(row.labelKey), percent: percent ?? 0 })}
                  />
                ) : (
                  <div className="h-full w-full rounded-full border border-dashed border-line" />
                )}
              </div>
              {percent != null && (
                <p className={`mt-1 text-[11px] ${percent > 100 ? 'text-loss' : 'text-muted'}`}>
                  {t('macro.percentLabel', { percent: percent ?? 0 })}
                </p>
              )}
            </div>
          )
        })}
      </div>
    </Card>
  )
}
