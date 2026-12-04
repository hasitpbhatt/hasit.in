import { useState } from 'react'
import { Button, Card, Input, Select } from '../ui'
import { Icon } from '../icons'
import { useLocale } from '../../i18n'
import type { TranslationKey } from '../../i18n/en'

type VegProteinSource = {
  id: string
  nameKey: TranslationKey
  proteinPer100gDry: number
  proteinPer100gCooked: number
  pricePerKg: number // in INR
}

const VEG_PROTEIN_SOURCES: VegProteinSource[] = [
  { id: 'toorDal', nameKey: 'vegProtein.toorDal', proteinPer100gDry: 22, proteinPer100gCooked: 7, pricePerKg: 120 },
  { id: 'moongDal', nameKey: 'vegProtein.moongDal', proteinPer100gDry: 24, proteinPer100gCooked: 7, pricePerKg: 110 },
  { id: 'masoorDal', nameKey: 'vegProtein.masoorDal', proteinPer100gDry: 25, proteinPer100gCooked: 9, pricePerKg: 100 },
  { id: 'chanaDal', nameKey: 'vegProtein.chanaDal', proteinPer100gDry: 21, proteinPer100gCooked: 8, pricePerKg: 90 },
  { id: 'uradDal', nameKey: 'vegProtein.uradDal', proteinPer100gDry: 25, proteinPer100gCooked: 8, pricePerKg: 110 },
  { id: 'rajma', nameKey: 'vegProtein.rajma', proteinPer100gDry: 24, proteinPer100gCooked: 9, pricePerKg: 130 },
  { id: 'chole', nameKey: 'vegProtein.chole', proteinPer100gDry: 19, proteinPer100gCooked: 9, pricePerKg: 100 },
  { id: 'lobia', nameKey: 'vegProtein.lobia', proteinPer100gDry: 23, proteinPer100gCooked: 8, pricePerKg: 90 },
  { id: 'soyaChunks', nameKey: 'vegProtein.soyaChunks', proteinPer100gDry: 52, proteinPer100gCooked: 16, pricePerKg: 180 },
  { id: 'paneer', nameKey: 'vegProtein.paneer', proteinPer100gDry: 18, proteinPer100gCooked: 18, pricePerKg: 300 },
  { id: 'tofu', nameKey: 'vegProtein.tofu', proteinPer100gDry: 8, proteinPer100gCooked: 8, pricePerKg: 200 },
  { id: 'curd', nameKey: 'vegProtein.curd', proteinPer100gDry: 3.5, proteinPer100gCooked: 3.5, pricePerKg: 60 },
  { id: 'greekYogurt', nameKey: 'vegProtein.greekYogurt', proteinPer100gDry: 10, proteinPer100gCooked: 10, pricePerKg: 150 },
  { id: 'milk', nameKey: 'vegProtein.milk', proteinPer100gDry: 3.3, proteinPer100gCooked: 3.3, pricePerKg: 50 },
  { id: 'peanuts', nameKey: 'vegProtein.peanuts', proteinPer100gDry: 26, proteinPer100gCooked: 26, pricePerKg: 140 },
  { id: 'almonds', nameKey: 'vegProtein.almonds', proteinPer100gDry: 21, proteinPer100gCooked: 21, pricePerKg: 650 },
  { id: 'cashews', nameKey: 'vegProtein.cashews', proteinPer100gDry: 18, proteinPer100gCooked: 18, pricePerKg: 700 },
  { id: 'walnuts', nameKey: 'vegProtein.walnuts', proteinPer100gDry: 15, proteinPer100gCooked: 15, pricePerKg: 600 },
]

type ResultItem = {
  source: VegProteinSource
  amount: number
  protein: number
  cost: number
  costPerGProtein: number
}

export function VegProteinCalculator({ onClose }: { onClose: () => void }) {
  const { t } = useLocale()
  const [weightMode, setWeightMode] = useState<'dry' | 'cooked'>('dry')
  const [budgetFilter, setBudgetFilter] = useState<number | null>(null)
  const [results, setResults] = useState<ResultItem[]>([])
  const [totalProtein, setTotalProtein] = useState(0)
  const [totalCost, setTotalCost] = useState(0)

  // Track amounts for each source
  const [amounts, setAmounts] = useState<Record<string, number>>({})

  const handleAmountChange = (sourceId: string, amount: number) => {
    setAmounts((prev) => ({ ...prev, [sourceId]: amount }))
    recalculate()
  }

  const recalculate = () => {
    const newResults: ResultItem[] = []
    let totalP = 0
    let totalC = 0

    for (const source of VEG_PROTEIN_SOURCES) {
      const amount = amounts[source.id] || 0
      if (amount <= 0) continue

      const proteinPer100g = weightMode === 'dry' ? source.proteinPer100gDry : source.proteinPer100gCooked
      const protein = (amount / 100) * proteinPer100g
      const cost = (amount / 1000) * source.pricePerKg
      const costPerGProtein = protein > 0 ? cost / protein : 0

      if (budgetFilter !== null && costPerGProtein > budgetFilter) continue

      newResults.push({ source, amount, protein, cost, costPerGProtein })
      totalP += protein
      totalC += cost
    }

    setResults(newResults)
    setTotalProtein(totalP)
    setTotalCost(totalC)
  }

  const filteredSources = VEG_PROTEIN_SOURCES.filter((source) => {
    const proteinPer100g = weightMode === 'dry' ? source.proteinPer100gDry : source.proteinPer100gCooked
    const costPerGProtein = proteinPer100g > 0 ? (source.pricePerKg / 1000) / (proteinPer100g / 100) : 0
    return budgetFilter === null || costPerGProtein <= budgetFilter
  })

  const handleAddToLog = () => {
    // This would integrate with the food logging system
    // For now, just show a message
    alert(`${t('vegProtein.addToLog')}: ${totalProtein.toFixed(1)}g protein, ₹${totalCost.toFixed(0)}`)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="veg-protein-title"
        tabIndex={-1}
        className="w-full max-w-2xl max-h-[90vh] rounded-t-2xl border border-line bg-surface p-5 shadow-xl sm:rounded-xl overflow-y-auto sm:max-h-[80vh]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 id="veg-protein-title" className="text-lg font-semibold">
            {t('vegProtein.title')}
          </h2>
          <Button variant="ghost" size="sm" onClick={onClose}>
            <Icon name="close" size={20} />
          </Button>
        </div>

        <p className="text-[13px] text-muted mb-4">{t('vegProtein.subtitle')}</p>

        {/* Controls */}
        <div className="grid gap-3 sm:grid-cols-3 mb-4">
          <div>
            <label className="block text-[12px] font-medium mb-1">{t('vegProtein.dryWeight')}</label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setWeightMode('dry')}
                className={`flex-1 py-2 px-3 rounded-lg text-[13px] font-medium transition-colors ${
                  weightMode === 'dry' ? 'bg-accent text-accent-fg' : 'bg-surface border border-line text-content hover:bg-surface-2'
                }`}
              >
                {t('vegProtein.dryWeight')}
              </button>
              <button
                type="button"
                onClick={() => setWeightMode('cooked')}
                className={`flex-1 py-2 px-3 rounded-lg text-[13px] font-medium transition-colors ${
                  weightMode === 'cooked' ? 'bg-accent text-accent-fg' : 'bg-surface border border-line text-content hover:bg-surface-2'
                }`}
              >
                {t('vegProtein.cookedWeight')}
              </button>
            </div>
          </div>
          <div>
            <label className="block text-[12px] font-medium mb-1">{t('vegProtein.budgetPerG')}</label>
            <Input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.5"
              placeholder="e.g., 2"
              value={budgetFilter ?? ''}
              onChange={(e) => {
                const val = e.target.value
                setBudgetFilter(val === '' ? null : Number(val))
              }}
            />
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={() => setBudgetFilter(null)}
              className="w-full px-3 py-2.5 rounded-lg text-[13px] font-medium text-accent hover:underline"
            >
              {t('vegProtein.filterByBudget')}
            </button>
          </div>
        </div>

        {/* Source List */}
        <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-2 mb-4">
          {filteredSources.map((source) => {
            const proteinPer100g = weightMode === 'dry' ? source.proteinPer100gDry : source.proteinPer100gCooked
            const costPerGProtein = proteinPer100g > 0 ? (source.pricePerKg / 1000) / (proteinPer100g / 100) : 0
            const amount = amounts[source.id] || 0
            const protein = amount > 0 ? (amount / 100) * proteinPer100g : 0
            const cost = amount > 0 ? (amount / 1000) * source.pricePerKg : 0

            return (
              <div
                key={source.id}
                className="flex items-center gap-3 p-3 bg-surface-2 rounded-lg border border-line"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-medium text-content truncate">{t(source.nameKey)}</p>
                  <p className="text-[11px] text-muted">
                    {proteinPer100g.toFixed(1)}g protein/100g · ₹{costPerGProtein.toFixed(1)}/g protein
                  </p>
                </div>
                <Input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max="1000"
                  step="10"
                  className="w-24"
                  value={amount}
                  onChange={(e) => handleAmountChange(source.id, Number(e.target.value) || 0)}
                  placeholder="0"
                />
                <span className="text-[12px] text-muted w-16 text-right">{amount}g</span>
              </div>
            )
          })}
        </div>

        {/* Results */}
        {results.length > 0 && (
          <div className="border-t border-line pt-4">
            <h3 className="text-[13px] font-medium text-content mb-3">{t('vegProtein.results')}</h3>
            <div className="space-y-2 max-h-[30vh] overflow-y-auto pr-2">
              {results.map((item) => (
                <div key={item.source.id} className="flex items-center justify-between p-2 bg-surface-2 rounded-lg">
                  <div>
                    <p className="text-[12px] font-medium text-content">{t(item.source.nameKey)}</p>
                    <p className="text-[11px] text-muted">
                      {item.amount}g → {item.protein.toFixed(1)}g protein
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[12px] font-medium text-content">₹{item.cost.toFixed(0)}</p>
                    <p className="text-[11px] text-muted">₹{item.costPerGProtein.toFixed(1)}/g protein</p>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-3 p-3 bg-accent/10 border border-accent/30 rounded-lg">
              <div className="flex justify-between text-[13px] font-medium">
                <span>{t('vegProtein.totalProtein')}: {totalProtein.toFixed(1)}g</span>
                <span>₹{totalCost.toFixed(0)}</span>
              </div>
              <div className="flex justify-between text-[11px] text-muted mt-1">
                <span>Avg ₹{(totalCost / Math.max(0.1, totalProtein)).toFixed(1)}/g protein</span>
              </div>
            </div>
            <Button className="mt-3 w-full" onClick={handleAddToLog}>
              {t('vegProtein.addToLog')}
            </Button>
          </div>
        )}

        {results.length === 0 && amounts && Object.values(amounts).some(v => v > 0) && (
          <div className="mt-4 p-3 rounded-lg bg-warn/10 border border-warn/30 text-warn text-[12px] text-center">
            No sources match your budget filter. Try increasing the budget or removing the filter.
          </div>
        )}
      </div>
    </div>
  )
}
