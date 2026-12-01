import { useEffect, useState } from 'react'
import { api, getQueueLength, subscribeToQueueChanges } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { useLocale } from '../../i18n'

type UnifiedQuota = {
  scan: { used: number; limit: number; resetAt?: number }
  coach: { used: number; limit: number; resetAt?: number }
}

function formatTimeUntil(timestamp: number): string {
  const now = Date.now()
  const diff = timestamp - now
  if (diff <= 0) return 'now'
  
  const hours = Math.floor(diff / (1000 * 60 * 60))
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60))
  
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m`
}

export function UnifiedAIBudgetBar() {
  const { user, loading: authLoading } = useAuth()
  const { t } = useLocale()
  const [quota, setQuota] = useState<UnifiedQuota | null>(null)
  const [loading, setLoading] = useState(true)
  const [offlineQueueLength, setOfflineQueueLength] = useState(0)

  useEffect(() => {
    if (!user) return
    let active = true
    const fetchQuota = async () => {
      try {
        const [scanRes, coachRes] = await Promise.all([
          api.get<{ quota: { used: number; limit: number; resetAt: number } }>('/fitness/scan/quota'),
          api.get<{ quota: { used: number; limit: number; resetAt: number } }>('/fitness/coach/quota'),
        ])
        if (active) {
          setQuota({
            scan: scanRes.quota,
            coach: coachRes.quota,
          })
          setLoading(false)
        }
      } catch {
        if (active) setLoading(false)
      }
    }
    fetchQuota()
    return () => { active = false }
  }, [user])

  // Subscribe to offline queue changes
  useEffect(() => {
    const unsubscribe = subscribeToQueueChanges(() => {
      setOfflineQueueLength(getQueueLength())
    })
    setOfflineQueueLength(getQueueLength())
    return unsubscribe
  }, [])

  if (authLoading || loading || !user || !quota) return null

  const totalUsed = quota.scan.used + quota.coach.used
  const totalLimit = quota.scan.limit + quota.coach.limit
  const totalRemaining = Math.max(0, totalLimit - totalUsed)
  const pctUsed = totalLimit > 0 ? Math.min(100, Math.round((totalUsed / totalLimit) * 100)) : 0

  // Use the earliest reset time
  const scanResetAt = quota.scan.resetAt ?? 0
  const coachResetAt = quota.coach.resetAt ?? 0
  const resetAt = Math.min(scanResetAt, coachResetAt)
  const timeUntilReset = formatTimeUntil(resetAt)

  const isExhausted = totalRemaining === 0
  const isLow = totalRemaining > 0 && totalRemaining <= 3

  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-3 mb-2">
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-medium text-content">{t('ai.budgetTitle')}</span>
          {offlineQueueLength > 0 && (
            <span className="text-[10px] font-medium text-warn bg-warn/10 px-1.5 py-0.5 rounded" aria-label="Pending sync">
              {offlineQueueLength} pending
            </span>
          )}
        </div>
        <span className={`num text-[12px] font-mono ${isExhausted ? 'text-loss' : isLow ? 'text-warn' : 'text-muted'}`}>
          {totalRemaining} / {totalLimit}
        </span>
      </div>

      <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={totalLimit} aria-valuenow={totalUsed} aria-label={t('ai.budgetProgress')}>
        <div
          className={`h-full rounded-full transition-[width] ${isExhausted ? 'bg-loss' : isLow ? 'bg-warn' : 'bg-accent'}`}
          style={{ width: `${pctUsed}%` }}
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
        <span>{t('ai.budgetShared')}</span>
        <span>{t('ai.budgetResets', { time: timeUntilReset })}</span>
      </div>

      {isExhausted && (
        <div className="mt-3 flex items-center gap-2 text-[12px] text-loss">
          <span aria-hidden="true">⚠</span>
          <span>{t('ai.budgetExhausted')}</span>
        </div>
      )}
    </div>
  )
}