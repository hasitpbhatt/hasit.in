import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, api, getQueueLength, subscribeToQueueChanges } from '../lib/api'
import { AI_EXHAUSTED_MESSAGE, aiExhausted } from '../lib/aiUsage'
import { useAuth } from '../lib/auth'
import { useEntitlement } from '../lib/useEntitlement'
import { AIUsageMeter } from '../components/ai/AIUsageMeter'
import { Button, Card, Input } from '../components/ui'
import { EmptyState } from '../components/feedback'
import { Icon } from '../components/icons'
import type { Food, FoodOption, ScanQuota } from '../lib/types'
import { useLocale } from '../i18n'

// Meal Template Types
type MealTemplate = {
  id: string
  nameKey: string
  descKey: string
  items: TemplateItem[]
}

type TemplateItem = {
  name: string
  calories: number
  protein_g: number
  carbs_g: number
  fat_g: number
  default_grams: number
}

// Pre-defined meal templates for Indian cuisines
const MEAL_TEMPLATES: MealTemplate[] = [
  {
    id: 'gujarati-thali',
    nameKey: 'foods.template.gujaratiThali',
    descKey: 'foods.template.gujaratiThaliDesc',
    items: [
      { name: 'Bajra Rotla (2)', calories: 180, protein_g: 5, carbs_g: 35, fat_g: 2, default_grams: 100 },
      { name: 'Moong Dal', calories: 120, protein_g: 8, carbs_g: 20, fat_g: 2, default_grams: 150 },
      { name: 'Kadhi', calories: 80, protein_g: 4, carbs_g: 8, fat_g: 3, default_grams: 150 },
      { name: 'Ringna no Shaak (Eggplant)', calories: 60, protein_g: 1, carbs_g: 8, fat_g: 3, default_grams: 100 },
      { name: 'Steamed Rice', calories: 130, protein_g: 3, carbs_g: 28, fat_g: 0, default_grams: 100 },
      { name: 'Kachumber Salad', calories: 25, protein_g: 1, carbs_g: 5, fat_g: 0, default_grams: 80 },
      { name: 'Chaas (Buttermilk)', calories: 40, protein_g: 3, carbs_g: 5, fat_g: 1, default_grams: 200 },
    ],
  },
  {
    id: 'punjabi-thali',
    nameKey: 'foods.template.punjabiThali',
    descKey: 'foods.template.punjabiThaliDesc',
    items: [
      { name: 'Tandoori Roti (2)', calories: 160, protein_g: 5, carbs_g: 32, fat_g: 2, default_grams: 80 },
      { name: 'Dal Makhani', calories: 180, protein_g: 8, carbs_g: 22, fat_g: 7, default_grams: 150 },
      { name: 'Paneer Butter Masala', calories: 220, protein_g: 12, carbs_g: 10, fat_g: 16, default_grams: 120 },
      { name: 'Boondi Raita', calories: 60, protein_g: 3, carbs_g: 5, fat_g: 3, default_grams: 100 },
      { name: 'Green Salad', calories: 20, protein_g: 1, carbs_g: 4, fat_g: 0, default_grams: 80 },
      { name: 'Sweet Lassi', calories: 150, protein_g: 5, carbs_g: 20, fat_g: 5, default_grams: 200 },
    ],
  },
  {
    id: 'south-indian-meals',
    nameKey: 'foods.template.southIndianMeals',
    descKey: 'foods.template.southIndianMealsDesc',
    items: [
      { name: 'Idli (3)', calories: 120, protein_g: 4, carbs_g: 24, fat_g: 1, default_grams: 150 },
      { name: 'Sambar', calories: 80, protein_g: 4, carbs_g: 12, fat_g: 2, default_grams: 150 },
      { name: 'Coconut Chutney', calories: 60, protein_g: 1, carbs_g: 4, fat_g: 5, default_grams: 50 },
      { name: 'Curd Rice', calories: 140, protein_g: 5, carbs_g: 22, fat_g: 3, default_grams: 150 },
      { name: 'Rasam', calories: 30, protein_g: 1, carbs_g: 5, fat_g: 1, default_grams: 100 },
    ],
  },
  {
    id: 'bengali-lunch',
    nameKey: 'foods.template.bengaliLunch',
    descKey: 'foods.template.bengaliLunchDesc',
    items: [
      { name: 'Steamed Rice (1.5 cup)', calories: 300, protein_g: 6, carbs_g: 66, fat_g: 0, default_grams: 225 },
      { name: 'Rui Macher Jhol (Fish Curry)', calories: 180, protein_g: 22, carbs_g: 5, fat_g: 8, default_grams: 150 },
      { name: 'Moong Dal', calories: 100, protein_g: 7, carbs_g: 15, fat_g: 2, default_grams: 120 },
      { name: 'Aloo Bhaja (Potato Fry)', calories: 120, protein_g: 2, carbs_g: 15, fat_g: 6, default_grams: 80 },
      { name: 'Tomato Chutney', calories: 40, protein_g: 1, carbs_g: 9, fat_g: 0, default_grams: 50 },
      { name: 'Mishti Doi', calories: 120, protein_g: 4, carbs_g: 18, fat_g: 4, default_grams: 100 },
    ],
  },
  {
    id: 'rajasthani-thali',
    nameKey: 'foods.template.rajasthaniThali',
    descKey: 'foods.template.rajasthaniThaliDesc',
    items: [
      { name: 'Bajra Roti (2)', calories: 180, protein_g: 5, carbs_g: 35, fat_g: 2, default_grams: 100 },
      { name: 'Dal Baati Churma', calories: 350, protein_g: 12, carbs_g: 55, fat_g: 12, default_grams: 200 },
      { name: 'Ker Sangri', calories: 80, protein_g: 3, carbs_g: 10, fat_g: 4, default_grams: 80 },
      { name: 'Gatte ki Sabzi', calories: 150, protein_g: 8, carbs_g: 15, fat_g: 8, default_grams: 120 },
      { name: 'Churma Ladoo', calories: 180, protein_g: 3, carbs_g: 24, fat_g: 8, default_grams: 50 },
    ],
  },
  {
    id: 'maharashtrian-thali',
    nameKey: 'foods.template.maharashtrianThali',
    descKey: 'foods.template.maharashtrianThaliDesc',
    items: [
      { name: 'Jowar Bhakri (2)', calories: 160, protein_g: 4, carbs_g: 34, fat_g: 1, default_grams: 90 },
      { name: 'Varan (Dal)', calories: 100, protein_g: 7, carbs_g: 16, fat_g: 2, default_grams: 120 },
      { name: 'Matki Usal', calories: 120, protein_g: 8, carbs_g: 18, fat_g: 3, default_grams: 100 },
      { name: 'Bharli Vangi (Stuffed Brinjal)', calories: 80, protein_g: 2, carbs_g: 10, fat_g: 4, default_grams: 100 },
      { name: 'Koshimbir (Salad)', calories: 30, protein_g: 1, carbs_g: 5, fat_g: 1, default_grams: 80 },
      { name: 'Solkadhi', calories: 40, protein_g: 1, carbs_g: 4, fat_g: 2, default_grams: 150 },
    ],
  },
  {
    id: 'north-indian-lunch',
    nameKey: 'foods.template.northIndianLunch',
    descKey: 'foods.template.northIndianLunchDesc',
    items: [
      { name: 'Wheat Roti (2)', calories: 160, protein_g: 5, carbs_g: 32, fat_g: 2, default_grams: 80 },
      { name: 'Arhar Dal', calories: 120, protein_g: 8, carbs_g: 20, fat_g: 2, default_grams: 150 },
      { name: 'Aloo Gobi Sabzi', calories: 100, protein_g: 3, carbs_g: 12, fat_g: 5, default_grams: 120 },
      { name: 'Cucumber Raita', calories: 50, protein_g: 2, carbs_g: 4, fat_g: 3, default_grams: 100 },
      { name: 'Mixed Salad', calories: 25, protein_g: 1, carbs_g: 5, fat_g: 0, default_grams: 80 },
      { name: 'Mango Pickle', calories: 30, protein_g: 0, carbs_g: 3, fat_g: 2, default_grams: 20 },
    ],
  },
]

type ManualForm = {
  name: string
  calories: string
  protein_g: string
  carbs_g: string
  fat_g: string
}

const EMPTY_MANUAL: ManualForm = {
  name: '',
  calories: '',
  protein_g: '',
  carbs_g: '',
  fat_g: '',
}

function numberOrZero(value: string) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function fetchFoods(query: string) {
  const suffix = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''
  return api.get<{ foods: Food[] }>(`/fitness/foods${suffix}`)
}

function optionToFood(option: FoodOption, index: number): Food {
  const portion = Math.max(option.portion_g, 1)
  const factor = 100 / portion
  return {
    id: `ai:${index}`,
    name: option.name,
    brand: option.description,
    category: 'AI estimate',
    per_100g_calories: Math.round(option.calories * factor * 10) / 10,
    per_100g_protein_g: Math.round(option.protein_g * factor * 10) / 10,
    per_100g_carbs_g: Math.round(option.carbs_g * factor * 10) / 10,
    per_100g_fat_g: Math.round(option.fat_g * factor * 10) / 10,
    default_portion_g: portion,
    portion_label: option.description,
  }
}

export default function Foods() {
  const { t } = useLocale()
  const { user, loading } = useAuth()
  const entitlement = useEntitlement(user?.id)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Food[] | null>(null)
  const [selected, setSelected] = useState<Food | null>(null)
  const [grams, setGrams] = useState('')
  const [manual, setManual] = useState<ManualForm>(EMPTY_MANUAL)
  const [busy, setBusy] = useState(false)
  const [searching, setSearching] = useState(false)
  const [aiSearching, setAiSearching] = useState(false)
  const [source, setSource] = useState<'db' | 'ai'>('db')
  const [quota, setQuota] = useState<ScanQuota | null>(null)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [offlineQueueLength, setOfflineQueueLength] = useState(0)
  const [pendingFoodId, setPendingFoodId] = useState<string | null>(null)
  const [oilAdjustment, setOilAdjustment] = useState<'home' | 'restaurant' | 'steamed' | 'none'>('none')

  // Subscribe to offline queue changes
  useEffect(() => {
    const unsubscribe = subscribeToQueueChanges(() => {
      setOfflineQueueLength(getQueueLength())
    })
    setOfflineQueueLength(getQueueLength())
    return unsubscribe
  }, [])

  useEffect(() => {
    if (!user) return
    let active = true
    fetchFoods('')
      .then((result) => {
        if (active) setResults(result.foods)
      })
      .catch(() => {
        if (active) setError('Could not load foods.')
      })
    return () => {
      active = false
    }
  }, [user])

  useEffect(() => {
    if (!user) return
    let active = true
    api.get<{ quota: ScanQuota; configured: boolean }>('/fitness/scan/quota')
      .then((result) => {
        if (!active) return
        setQuota(result.quota)
        setConfigured(result.configured)
      })
      .catch(() => {
        // The meter is advisory; the search endpoint remains authoritative.
      })
    return () => {
      active = false
    }
  }, [user])

  // Handle meal template selection
  const handleTemplateSelect = (template: MealTemplate) => {
    setSource('db')
    const totalCalories = template.items.reduce((sum, item) => sum + item.calories, 0)
    const totalProtein = template.items.reduce((sum, item) => sum + item.protein_g, 0)
    const totalCarbs = template.items.reduce((sum, item) => sum + item.carbs_g, 0)
    const totalFat = template.items.reduce((sum, item) => sum + item.fat_g, 0)
    
    // Create a composite food entry
    const compositeFood: Food = {
      id: `template:${template.id}`,
      name: t(template.nameKey as any),
      brand: t(template.descKey as any),
      category: 'Meal Template',
      per_100g_calories: Math.round((totalCalories / template.items.reduce((s, i) => s + i.default_grams, 0)) * 100),
      per_100g_protein_g: Math.round((totalProtein / template.items.reduce((s, i) => s + i.default_grams, 0)) * 100 * 10) / 10,
      per_100g_carbs_g: Math.round((totalCarbs / template.items.reduce((s, i) => s + i.default_grams, 0)) * 100 * 10) / 10,
      per_100g_fat_g: Math.round((totalFat / template.items.reduce((s, i) => s + i.default_grams, 0)) * 100 * 10) / 10,
      default_portion_g: template.items.reduce((s, i) => s + i.default_grams, 0),
      portion_label: template.items.map(i => `${i.name} (${i.default_grams}g)`).join(', '),
    }
    setSelected(compositeFood)
    setGrams(String(compositeFood.default_portion_g))
    setMessage(`${t(template.nameKey as any)} loaded. ${t('foods.template.adjustPortions')}`)
  }

  // MealTemplates Component
  function MealTemplates({ onSelect }: { onSelect: (template: MealTemplate) => void }) {
    const { t } = useLocale()
    
    return (
      <div className="border-t border-line">
        <div className="px-4 py-3">
          <h3 className="font-semibold text-content">{t('foods.templates')}</h3>
          <p className="text-[12px] text-muted">{t('foods.templatesSubtitle')}</p>
        </div>
        <div className="flex flex-col divide-y divide-line px-3 py-2">
          {MEAL_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              onClick={() => onSelect(template)}
              className="flex items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-surface-2 rounded-lg"
            >
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-medium text-content truncate">{t(template.nameKey as any)}</p>
                <p className="text-[11px] text-muted truncate">{t(template.descKey as any)}</p>
              </div>
              <Icon name="chevron-right" size={18} className="text-muted shrink-0" />
            </button>
          ))}
        </div>
      </div>
    )
  }

  // OilEstimator Component
  function OilEstimator({ 
    baseFat, 
    onChange, 
    adjustment 
  }: { 
    baseFat: number
    onChange: (adj: 'home' | 'restaurant' | 'steamed' | 'none') => void
    adjustment: 'home' | 'restaurant' | 'steamed' | 'none'
  }) {
    const { t } = useLocale()
    
    const options = [
      { value: 'steamed' as const, label: t('foods.template.steamed'), fatMultiplier: 0, color: 'text-gain' },
      { value: 'home' as const, label: t('foods.template.homeOil'), fatMultiplier: 1, color: 'text-content' },
      { value: 'restaurant' as const, label: t('foods.template.restaurantOil'), fatMultiplier: 2, color: 'text-warn' },
    ]
    
    const selectedOption = options.find(o => o.value === adjustment)
    const adjustedFat = selectedOption ? Math.round(baseFat * selectedOption.fatMultiplier) : baseFat
    const fatDiff = adjustedFat - baseFat
    
    return (
      <details className="group">
        <summary className="flex items-center gap-2 text-[12px] font-medium text-content cursor-pointer list-none">
          <Icon name="droplet" size={16} className="text-muted" />
          {t('foods.template.oilEstimator')}
          <span className="ml-auto text-[11px] text-muted">({t('foods.template.oilEstimatorDesc')})</span>
          <Icon name="chevron-down" size={14} className="text-muted transition-transform group-open:rotate-180" />
        </summary>
        <div className="mt-2 p-3 bg-surface-2 rounded-lg border border-line space-y-2">
          <p className="text-[11px] text-muted">
            Base fat: {baseFat}g → Adjusted: <span className="font-medium {selectedOption?.color || 'text-content'}">{adjustedFat}g</span> 
            {fatDiff > 0 && <span className="text-warn">(+{fatDiff}g)</span>}
            {fatDiff < 0 && <span className="text-gain">({fatDiff}g)</span>}
          </p>
          <div className="flex flex-wrap gap-2">
            {options.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => onChange(opt.value)}
                className={`px-3 py-1.5 rounded-full text-[11px] font-medium transition-all border ${
                  adjustment === opt.value
                    ? 'bg-accent text-accent-fg border-accent'
                    : 'bg-surface border-line text-content hover:bg-surface-2'
                } ${opt.color}`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {adjustment !== 'none' && (
            <button
              type="button"
              onClick={() => onChange('none')}
              className="text-[11px] text-accent hover:underline"
            >
              Reset to base
            </button>
          )}
        </div>
      </details>
    )
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-6" role="status" aria-label="Loading foods">
        <div className="h-20 animate-pulse rounded-xl border border-line bg-surface" />
        <div className="h-80 animate-pulse rounded-xl border border-line bg-surface" />
      </div>
    )
  }

  if (!user) {
    return (
      <Card className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-lg font-semibold">Food database</h1>
        <p className="mt-2 text-[13px] text-muted">Sign in to search foods and log a meal.</p>
        <Link to="/login" className="btn-primary mt-4 inline-flex">Sign in with Google</Link>
      </Card>
    )
  }

  const aiTools = entitlement?.features.ai_tools ?? true

  const search = async (event: React.FormEvent) => {
    event.preventDefault()
    setSearching(true)
    setError(null)
    try {
      const result = await fetchFoods(query)
      setResults(result.foods)
      setSelected(null)
      setSource('db')
    } catch {
      setError('Could not search foods.')
    } finally {
      setSearching(false)
    }
  }

  const aiSearch = async () => {
    if (!aiTools) {
      setError('AI search is part of Plus. Ask your coach to enable access.')
      return
    }
    const searchQuery = query.trim()
    if (searchQuery.length < 2) {
      setError('Type at least 2 characters to search with AI.')
      return
    }
    setAiSearching(true)
    setError(null)
    setMessage(null)
    try {
      const result = await api.post<{
        options: FoodOption[]
        quota?: { used: number; limit: number }
      }>('/fitness/scan/suggest', { query: searchQuery })
      setResults(result.options.map(optionToFood))
      setSelected(null)
      setQuota(result.quota ?? null)
      setSource('ai')
      setMessage(
        result.options.length === 0
          ? 'No AI matches. Try a different search or add it manually.'
          : `AI found ${result.options.length} options.`
      )
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 429
          ? AI_EXHAUSTED_MESSAGE
          : err instanceof ApiError
            ? err.message
            : 'Could not search with AI.',
      )
    } finally {
      setAiSearching(false)
    }
  }

  const choose = (food: Food) => {
    setSelected(food)
    setGrams(String(food.default_portion_g))
    setMessage(null)
    setError(null)
    setOilAdjustment('none')
  }

  const gramsNumber = Number(grams)
  const factor = Number.isFinite(gramsNumber) && gramsNumber > 0 ? gramsNumber / 100 : 0
  
  // Oil adjustment multipliers
  const oilMultipliers = { steamed: 0, home: 1, restaurant: 2, none: 1 }
  const oilMultiplier = oilMultipliers[oilAdjustment] ?? 1
  
  const portion = selected
    ? {
        calories: Math.round(selected.per_100g_calories * factor) + (oilAdjustment !== 'none' && oilAdjustment !== 'steamed' ? Math.round((oilMultiplier - 1) * 9 * factor * 10) : 0), // ~9 kcal per g fat
        protein: Math.round(selected.per_100g_protein_g * factor * 10) / 10,
        carbs: Math.round(selected.per_100g_carbs_g * factor * 10) / 10,
        fat: Math.round(selected.per_100g_fat_g * factor * oilMultiplier * 10) / 10,
      }
    : null

  const logFood = async () => {
    if (!selected || !portion) return
    if (!Number.isFinite(gramsNumber) || gramsNumber <= 0 || gramsNumber > 5_000) {
      setError('Enter a portion between 1 and 5,000 g.')
      return
    }
    setBusy(true)
    setError(null)
    setMessage(null)
    
    const foodId = `temp-${Date.now()}`
    setPendingFoodId(foodId)
    
    try {
      const payload = selected.id.startsWith('ai:')
        ? {
            manual: {
              name: selected.name,
              calories: portion.calories,
              protein_g: portion.protein,
              carbs_g: portion.carbs,
              fat_g: portion.fat,
            },
          }
        : { food_id: selected.id, grams: gramsNumber }
      const result = await api.post<{ item: { calories: number } }>('/fitness/foods/log', payload)
      setMessage(`Added about ${result.item.calories} kcal to today.`)
      setSelected(null)
      setGrams('')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not log that food.')
    } finally {
      setBusy(false)
      setPendingFoodId(null)
    }
  }

  const logManual = async () => {
    if (!manual.name.trim()) {
      setError('Give the food a name.')
      return
    }
    setBusy(true)
    setError(null)
    setMessage(null)
    
    const foodId = `temp-${Date.now()}`
    setPendingFoodId(foodId)
    
    try {
      const result = await api.post<{ item: { calories: number } }>('/fitness/foods/log', {
        manual: {
          name: manual.name.trim(),
          calories: numberOrZero(manual.calories),
          protein_g: numberOrZero(manual.protein_g),
          carbs_g: numberOrZero(manual.carbs_g),
          fat_g: numberOrZero(manual.fat_g),
        },
      })
      setMessage(`Added ${result.item.calories} kcal to today.`)
      setManual(EMPTY_MANUAL)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not log that food.')
    } finally {
      setBusy(false)
      setPendingFoodId(null)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {offlineQueueLength > 0 && (
        <div className="flex items-center justify-between gap-2 px-4 py-2 rounded-lg border border-warn/30 bg-warn/5 text-warn text-[12px]">
          <span>Syncing {offlineQueueLength} change{offlineQueueLength > 1 ? 's' : ''}…</span>
          <span className="animate-pulse" aria-hidden="true">⟳</span>
        </div>
      )}
      <div>
        <h1 className="text-xl font-semibold">Food database</h1>
        <p className="mt-1 text-[13px] text-muted">
          Search common Indian foods and brands, then scale the portion before logging.
        </p>
      </div>

      {(message || error) && (
        <div className={`rounded-lg border px-3 py-2 text-[12px] ${error ? 'border-loss/30 bg-loss/5 text-loss' : 'border-gain/30 bg-gain/5 text-gain'}`} role="status">
          {error ?? message}
        </div>
      )}

      {aiTools ? (
        <AIUsageMeter quota={quota} configured={configured} />
      ) : (
        <p className="rounded-lg border border-line bg-surface px-3 py-2 text-[12px] text-muted">
          AI search is part of Plus. Ask your coach to enable access; manual search and logging
          stay free.
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        <Card>
          <form onSubmit={(event) => void search(event)} className="flex flex-col gap-2 border-b border-line px-4 py-3 sm:flex-row sm:flex-wrap">
            <Input
              className="flex-1"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('foods.searchPlaceholder')}
              aria-label={t('foods.search')}
            />
            <div className="flex gap-2">
              <Button type="submit" loading={searching} className="flex-1 sm:flex-none">{t('foods.searchButton')}</Button>
              <Button
                type="button"
                variant="secondary"
                loading={aiSearching}
                disabled={!aiTools || aiExhausted(quota) || configured === false}
                onClick={() => void aiSearch()}
                className="flex-1 sm:flex-none"
              >
                {t('foods.aiSearch')}
              </Button>
            </div>
          </form>
          {source === 'ai' && results && results.length > 0 && (
            <p className="border-b border-line bg-surface-2 px-4 py-2 text-[11px] text-muted">
              {t('foods.aiEstimate')}
            </p>
          )}
          
          {/* Composite Meal Templates */}
          <MealTemplates onSelect={handleTemplateSelect} />
          
          {/* No nested scroll area: on a phone a scroll region inside a
              scrolling page is a trap. The list simply grows. */}
          <div>
            {results === null ? (
              <div className="flex flex-col gap-2 p-4">
                {[0, 1, 2].map((index) => (
                  <div key={index} className="h-16 animate-pulse rounded-lg bg-surface-2" />
                ))}
              </div>
            ) : results.length === 0 ? (
              <EmptyState
                icon="search"
                title={t('foods.noMatches')}
                description={t('foods.noMatchesBody')}
              />
            ) : (
              <div className="flex flex-col divide-y divide-line">
                {results.map((food) => (
                  <button
                    key={food.id}
                    type="button"
                    onClick={() => choose(food)}
                    className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2 ${
                      selected?.id === food.id ? 'bg-surface-2' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium">{food.name}</p>
                      <p className="truncate text-[12px] text-muted">
                        {[food.brand, food.category].filter(Boolean).join(' · ') || 'Food'}
                      </p>
                    </div>
                    <div className="num shrink-0 text-right text-[12px] text-muted">
                      <p>{Math.round(food.per_100g_calories)} kcal</p>
                      <p className="text-[11px]">per 100 g</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <div className="px-4 py-3">
              <h2 className="font-semibold text-content">{t('foods.portion')}</h2>
              <p className="text-[12px] text-muted">
                {selected ? selected.name : 'Choose a food from the list.'}
              </p>
            </div>
            {selected && portion ? (
              <div className="flex flex-col gap-3 px-4 pb-4">
                <label className="text-[12px] font-medium text-content">
                  Amount (g)
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="1"
                    max="5000"
                    className="mt-1"
                    value={grams}
                    onChange={(event) => setGrams(event.target.value)}
                  />
                </label>
                {selected.portion_label && (
                  <p className="text-[12px] text-muted">
                    Default: {selected.portion_label} ({selected.default_portion_g} g)
                  </p>
                )}
                {/* Oil Estimator */}
                <OilEstimator 
                  baseFat={portion.fat} 
                  onChange={setOilAdjustment}
                  adjustment={oilAdjustment}
                />
                <div className="grid grid-cols-2 gap-2 text-[12px]">
                  <p className="rounded-lg bg-surface-2 px-2 py-1.5">Calories <span className="num font-medium">{portion.calories}</span></p>
                  <p className="rounded-lg bg-surface-2 px-2 py-1.5">Protein <span className="num font-medium">{portion.protein} g</span></p>
                  <p className="rounded-lg bg-surface-2 px-2 py-1.5">Carbs <span className="num font-medium">{portion.carbs} g</span></p>
                  <p className="rounded-lg bg-surface-2 px-2 py-1.5">Fat <span className="num font-medium">{portion.fat} g</span></p>
                </div>
                <Button onClick={() => void logFood()} loading={busy}>Add to today</Button>
                <Link to="/dashboard" className="text-center text-[12px] text-muted hover:text-content">
                  View today&apos;s dashboard
                </Link>
              </div>
            ) : (
              <div className="px-4 pb-6 text-[13px] text-muted">
                Search or pick a food to see its scaled nutrition.
              </div>
            )}
          </Card>

          <Card>
            <div className="px-4 py-3">
              <h2 className="font-semibold text-content">{t('foods.manualEntry')}</h2>
              <p className="text-[12px] text-muted">Not in the list? Enter the nutrition yourself.</p>
            </div>
            <div className="flex flex-col gap-3 px-4 pb-4">
              <Input
                placeholder={t('foods.namePlaceholder')}
                aria-label={t('foods.namePlaceholder')}
                value={manual.name}
                onChange={(event) => setManual((previous) => ({ ...previous, name: event.target.value }))}
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  type="number"
                  inputMode="decimal"
                  placeholder={t('macro.calories')}
                  aria-label={t('macro.calories')}
                  value={manual.calories}
                  onChange={(event) => setManual((previous) => ({ ...previous, calories: event.target.value }))}
                />
                <Input
                  type="number"
                  inputMode="decimal"
                  placeholder={t('macro.protein')}
                  aria-label={t('macro.protein')}
                  value={manual.protein_g}
                  onChange={(event) => setManual((previous) => ({ ...previous, protein_g: event.target.value }))}
                />
                <Input
                  type="number"
                  inputMode="decimal"
                  placeholder={t('macro.carbs')}
                  aria-label={t('macro.carbs')}
                  value={manual.carbs_g}
                  onChange={(event) => setManual((previous) => ({ ...previous, carbs_g: event.target.value }))}
                />
                <Input
                  type="number"
                  inputMode="decimal"
                  placeholder={t('macro.fat')}
                  aria-label={t('macro.fat')}
                  value={manual.fat_g}
                  onChange={(event) => setManual((previous) => ({ ...previous, fat_g: event.target.value }))}
                />
              </div>
              <Button variant="secondary" onClick={() => void logManual()} loading={busy}>
                Add manual food
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
