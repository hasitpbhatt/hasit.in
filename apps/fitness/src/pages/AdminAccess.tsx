import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { Button, Card, Input } from '../components/ui'
import { ConfirmDialog } from '../components/feedback'
import type { EntitlementStatus, FitnessTier } from '../lib/types'
import { useLocale } from '../i18n'

type AccessMember = {
  user_id: string
  email: string
  username: string
  display_name: string | null
  role: string
  created_at: number
  entitlement_updated_at: number | null
  tier: FitnessTier
  tier_label: string
  status: EntitlementStatus
  is_active: boolean
  trial_ends_at: number | null
  ends_at: number | null
  note: string | null
  source: 'admin' | 'grant' | 'default'
  features: { ai_tools: boolean }
}

type AccessResponse = {
  members: AccessMember[]
  server_time: number
}

const STATUS_OPTIONS = [
  { value: 'active', labelKey: 'admin.active' },
  { value: 'trial', labelKey: 'admin.trial' },
  { value: 'revoked', labelKey: 'admin.revoked' },
] as const

function formatDate(value: number | null, locale: string, t: ReturnType<typeof useLocale>['t']): string {
  if (value == null) return t('admin.noExpiry')
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return t('admin.unknown')
  return date.toLocaleDateString(locale === 'hi' ? 'hi-IN' : locale === 'gu' ? 'gu-IN' : 'en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function Badge({
  children,
  tone = 'muted',
}: {
  children: React.ReactNode
  tone?: 'muted' | 'accent' | 'warn'
}) {
  const className =
    tone === 'accent'
      ? 'bg-accent/10 text-accent'
      : tone === 'warn'
        ? 'bg-warn/10 text-warn'
        : 'bg-surface-2 text-muted'
  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${className}`}>{children}</span>
  )
}

function AccessEditor({ member, onSaved }: { member: AccessMember; onSaved: () => void }) {
  const { t } = useLocale()
  const [tier, setTier] = useState<FitnessTier>(member.tier)
  const [status, setStatus] = useState<'active' | 'trial' | 'revoked'>(
    member.status === 'trial' || member.status === 'revoked' ? member.status : 'active',
  )
  const [trialDays, setTrialDays] = useState('14')
  const [note, setNote] = useState(member.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmRevoke, setConfirmRevoke] = useState(false)

  const save = async (nextTier = tier, nextStatus = status) => {
    setBusy(true)
    setError(null)
    try {
      await api.put(`/admin/entitlements/${member.user_id}`, {
        tier: nextTier,
        status: nextTier === 'free' ? 'active' : nextStatus,
        trial_days: Number(trialDays) || 14,
        note: note.trim() || undefined,
      })
      onSaved()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('admin.accessUpdateError'))
    } finally {
      setBusy(false)
    }
  }

  if (member.role === 'admin') {
    return (
      <p className="text-[11px] text-muted">
        {t('admin.adminAutomatic')}
      </p>
    )
  }

  return (
    <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[10px] uppercase tracking-wide text-muted">
          {t('admin.tier')}
          <select
            className="input h-9 w-28 text-[12px]"
            value={tier}
            onChange={(event) => setTier(event.target.value as FitnessTier)}
          >
            <option value="free">{t('admin.free')}</option>
            <option value="plus">{t('admin.plus')}</option>
            <option value="coach">{t('admin.coach')}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[10px] uppercase tracking-wide text-muted">
          {t('admin.status')}
          <select
            className="input h-9 w-28 text-[12px]"
            value={status}
            disabled={tier === 'free'}
            onChange={(event) => setStatus(event.target.value as 'active' | 'trial' | 'revoked')}
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(option.labelKey)}
              </option>
            ))}
          </select>
        </label>
        {tier !== 'free' && status === 'trial' && (
          <label className="flex flex-col gap-1 text-[10px] uppercase tracking-wide text-muted">
            {t('admin.trialDays')}
            <Input
              type="number"
              min={1}
              max={90}
              value={trialDays}
              onChange={(event) => setTrialDays(event.target.value)}
              className="h-9 w-24 text-[12px]"
            />
          </label>
        )}
        <label className="flex min-w-[10rem] flex-1 flex-col gap-1 text-[10px] uppercase tracking-wide text-muted">
          {t('admin.staffNote')}
          <Input
            value={note}
            maxLength={200}
            placeholder={t('admin.optionalMemberNote')}
            onChange={(event) => setNote(event.target.value)}
            className="h-9 text-[12px]"
          />
        </label>
        <Button type="button" size="sm" loading={busy} onClick={() => void save()}>
          {t('admin.save')}
        </Button>
        {member.is_active && (
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={busy}
            onClick={() => setConfirmRevoke(true)}
          >
            {t('admin.revoke')}
          </Button>
        )}
      </div>
      {error && (
        <p className="text-[11px] text-loss" role="alert">
          {error}
        </p>
      )}
      <ConfirmDialog
        open={confirmRevoke}
        title={t('admin.revokeTitle', { username: member.username })}
        description={t('admin.revokeBody')}
        confirmLabel={t('admin.revokeAccess')}
        busy={busy}
        onCancel={() => setConfirmRevoke(false)}
        onConfirm={() => {
          void save(member.tier === 'free' ? 'plus' : member.tier, 'revoked')
          setConfirmRevoke(false)
        }}
      />
    </div>
  )
}

export default function AdminAccess() {
  const { user, loading } = useAuth()
  const { t, locale } = useLocale()
  const [members, setMembers] = useState<AccessMember[] | null>(null)
  const [query, setQuery] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [fetching, setFetching] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retryKey, setRetryKey] = useState(0)

  useEffect(() => {
    if (user?.role !== 'admin') return
    let active = true
    const params = new URLSearchParams({ limit: '100' })
    if (appliedQuery) params.set('q', appliedQuery)
    api
      .get<AccessResponse>(`/admin/entitlements?${params.toString()}`)
      .then((result) => {
        if (!active) return
        setMembers(result.members)
        setError(null)
      })
      .catch(() => {
        if (!active) return
        setError('Could not load access levels.')
      })
      .finally(() => {
        if (active) setFetching(false)
      })
    return () => {
      active = false
    }
  }, [user, appliedQuery, retryKey])

  if (loading) {
    return (
      <div
        className="mx-auto flex max-w-5xl flex-col gap-4"
        role="status"
        aria-label={t('admin.loadingAccess')}
      >
        <div className="h-24 animate-pulse rounded-xl border border-line bg-surface" />
        <div className="h-64 animate-pulse rounded-xl border border-line bg-surface" />
      </div>
    )
  }

  if (!user) {
    return (
      <Card className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-lg font-semibold">{t('admin.accessTitle')}</h1>
        <p className="mt-2 text-[13px] text-muted">{t('admin.signInAdmin')}</p>
        <Link to="/login" className="btn-primary mt-4 inline-flex">
          Sign in
        </Link>
      </Card>
    )
  }

  if (user.role !== 'admin') {
    return (
      <Card className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-lg font-semibold">{t('admin.adminsOnly')}</h1>
        <p className="mt-2 text-[13px] text-muted">{t('admin.managedAccess')}</p>
        <Link to="/dashboard" className="btn-secondary mt-4 inline-flex">
          {t('admin.backDashboard')}
        </Link>
      </Card>
    )
  }

  const search = (event: React.FormEvent) => {
    event.preventDefault()
    setFetching(true)
    const next = query.trim()
    if (next === appliedQuery) {
      setRetryKey((key) => key + 1)
      return
    }
    setAppliedQuery(next)
  }

  const refresh = () => {
    setFetching(true)
    setRetryKey((key) => key + 1)
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('admin.accessTitle')}</h1>
          <p className="mt-1 text-[13px] text-muted">
            {t('admin.accessIntro')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/admin/members" className="btn-secondary">
            {t('admin.membersNav')}
          </Link>
          <Link to="/admin/notifications" className="btn-secondary">
            {t('admin.notificationsNav')}
          </Link>
        </div>
      </div>

      <form onSubmit={search} className="flex flex-wrap items-center gap-2">
        <label htmlFor="access-search" className="sr-only">
          {t('admin.accessSearchLabel')}
        </label>
        <Input
          id="access-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('admin.searchPlaceholder')}
          className="max-w-sm flex-1"
        />
        <Button type="submit" size="sm" loading={fetching}>
          {t('admin.search')}
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={refresh} disabled={fetching}>
          {t('admin.refresh')}
        </Button>
      </form>

      {error && (
        <div
          className="rounded-lg border border-loss/30 bg-loss/5 px-3 py-2 text-[12px] text-loss"
          role="alert"
        >
          {error}
        </div>
      )}

      {members && (
        <p className="text-[12px] text-muted" aria-live="polite">
          {members.length} {t(members.length === 1 ? 'admin.memberCountSingular' : 'admin.memberCountPlural')}
          {appliedQuery ? t('admin.matchingQuery', { query: appliedQuery }) : ''}{t('admin.aiRequirement')}
        </p>
      )}

      {members && members.length === 0 && !fetching && (
        <Card className="p-8 text-center">
          <p className="text-[14px] font-medium">{t('admin.noMatchingMembers')}</p>
          <p className="mt-1 text-[12px] text-muted">{t('admin.tryMemberSearch')}</p>
        </Card>
      )}

      {members && members.length > 0 && (
        <Card className={`overflow-hidden ${fetching ? 'opacity-60' : ''}`}>
          <div className="divide-y divide-line">
            {members.map((member) => (
              <div key={member.user_id} className="px-4 py-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate text-[13px] font-semibold">
                        {member.display_name || member.username}
                      </p>
                      <Badge tone={member.role === 'admin' ? 'accent' : 'muted'}>
                        {member.role}
                      </Badge>
                      <Badge tone={member.is_active ? 'accent' : 'warn'}>{member.tier_label}</Badge>
                      <Badge>{member.status}</Badge>
                    </div>
                    <p className="truncate text-[12px] text-muted">
                      {member.email} @{member.username}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {member.status === 'trial'
                        ? t('admin.trialEnds', { date: formatDate(member.ends_at, locale, t) })
                        : member.ends_at
                          ? t('admin.accessEnds', { date: formatDate(member.ends_at, locale, t) })
                          : member.source === 'admin'
                            ? t('admin.adminNeverExpires')
                            : 'No expiry'}
                      {member.entitlement_updated_at
                        ? t('admin.updated', { date: formatDate(member.entitlement_updated_at, locale, t) })
                        : ''}
                    </p>
                    {member.note && (
                      <p className="mt-1 text-[11px] text-muted">Note: {member.note}</p>
                    )}
                  </div>
                </div>
                <AccessEditor member={member} onSaved={refresh} />
              </div>
            ))}
          </div>
        </Card>
      )}

      {!members && fetching && (
        <div
          className="h-64 animate-pulse rounded-xl border border-line bg-surface"
          role="status"
          aria-label={t('admin.loadingAccessLevels')}
        />
      )}
    </div>
  )
}
