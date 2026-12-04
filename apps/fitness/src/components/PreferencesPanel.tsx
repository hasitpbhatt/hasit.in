import { useState } from 'react'
import { api } from '../lib/api'
import type { Preferences } from '../lib/types'
import { Button, Card, Input } from './ui'
import { ConfirmDialog } from './feedback'
import { useLocale } from '../i18n'

type Props = {
  preferences: Preferences | null
  onChange: (preferences: Preferences | null) => void
  onClose?: () => void
}

type TagGroup = 'diets' | 'allergens' | 'avoid' | 'likes'

const GROUPS: Array<{ key: TagGroup; labelKey: 'prefs.diet' | 'prefs.allergens' | 'prefs.avoid' | 'prefs.likes' }> = [
  { key: 'diets', labelKey: 'prefs.diet' },
  { key: 'allergens', labelKey: 'prefs.allergens' },
  { key: 'avoid', labelKey: 'prefs.avoid' },
  { key: 'likes', labelKey: 'prefs.likes' },
]

function Tag({ label, onRemove, removeLabel }: { label: string; onRemove?: () => void; removeLabel: (label: string) => string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1 text-[12px] text-content">
      {label}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="text-muted hover:text-loss"
          aria-label={removeLabel(label)}
        >
          ✕
        </button>
      )}
    </span>
  )
}

/**
 * Shows what the coach has learned about the member's diet and lets them fix
 * it. Whatever is listed here is applied to every scan, food search, meal plan
 * and coach reply.
 */
export function PreferencesPanel({ preferences, onChange, onClose }: Props) {
  const { t } = useLocale()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [notes, setNotes] = useState(preferences?.notes ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmForget, setConfirmForget] = useState(false)

  const diets = preferences?.diets ?? []
  const allergens = preferences?.allergens ?? []
  const avoid = preferences?.avoid ?? []
  const likes = preferences?.likes ?? []

  const total = diets.length + allergens.length + avoid.length + likes.length + (preferences?.notes ? 1 : 0)

  const save = async (next: Preferences) => {
    setBusy(true)
    setError(null)
    try {
      const result = await api.put<{ preferences: Preferences }>('/fitness/preferences', {
        preferences: next,
      })
      onChange(result.preferences)
      setEditing(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your preferences.')
    } finally {
      setBusy(false)
    }
  }

  const removeTag = async (group: TagGroup, value: string) => {
    if (!preferences) return
    const next = { ...preferences, [group]: preferences[group].filter((tag: string) => tag !== value) }
    await save(next)
  }

  const addTag = async () => {
    const value = draft.trim().toLowerCase()
    if (!value || !preferences) return
    const group = GROUPS.find((g) => (preferences[g.key] as string[]).length === 0) ?? GROUPS[0]
    const next = { ...preferences, [group.key]: [...preferences[group.key], value] }
    setDraft('')
    await save(next)
  }

  const forget = async () => {
    setBusy(true)
    setError(null)
    try {
      await api.del('/fitness/preferences')
      onChange(null)
      setEditing(false)
      setNotes('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear your preferences.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-[13px] font-semibold">{t('prefs.title')}</h2>
          <p className="mt-0.5 text-[11px] text-muted">
            {t('prefs.subtitle')}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="tap rounded p-1 text-muted hover:text-content"
            aria-label={t('prefs.close')}
          >
            ✕
          </button>
        )}
        {preferences && !editing && (
          <Button variant="secondary" size="sm" onClick={() => setEditing(true)} disabled={busy}>
            {t('prefs.edit')}
          </Button>
        )}
      </div>

      {error && <p className="mt-2 text-[12px] text-loss">{error}</p>}

      {!preferences && !editing && (
        <p className="mt-3 text-[12px] text-muted">
          {t('prefs.empty')} {t('prefs.emptyBody')}
        </p>
      )}

      {preferences && (
        <div className="mt-3 space-y-2">
          {GROUPS.map((group) => {
            const values = preferences[group.key]
            if (!values.length) return null
            return (
              <div key={group.key} className="flex flex-wrap items-center gap-1.5">
                <span className="w-20 text-[11px] uppercase tracking-wide text-muted">{t(group.labelKey)}</span>
                {values.map((value) => (
                  <Tag
                    key={value}
                    label={value}
                    removeLabel={(label) => t('prefs.remove', { label })}
                    onRemove={editing ? () => void removeTag(group.key, value) : undefined}
                  />
                ))}
              </div>
            )
          })}
          {preferences.notes && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="w-20 text-[11px] uppercase tracking-wide text-muted">{t('prefs.notes')}</span>
              <Tag
                label={preferences.notes}
                removeLabel={(label) => t('prefs.remove', { label })}
                onRemove={editing ? () => void save({ ...preferences, notes: '' }) : undefined}
              />
            </div>
          )}
          {total === 0 && (
            <p className="text-[12px] text-muted">{t('prefs.noPreferences')}</p>
          )}
        </div>
      )}

      {editing && preferences && (
        <div className="mt-3 space-y-3 border-t border-line pt-3">
          <div>
            <label htmlFor="pref-new" className="block text-[11px] font-medium">
              {t('prefs.add')}
            </label>
            <div className="mt-1 flex gap-2">
              <Input
                id="pref-new"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={t('prefs.addPlaceholder')}
                className="flex-1"
                maxLength={60}
              />
              <Button variant="secondary" onClick={() => void addTag()} disabled={busy || !draft.trim()}>
                {t('prefs.addButton')}
              </Button>
            </div>
          </div>
          <div>
            <label htmlFor="pref-notes" className="block text-[11px] font-medium">
              {t('prefs.notes')}
            </label>
            <Input
              id="pref-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder={t('prefs.notesPlaceholder')}
              maxLength={200}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void save({ ...preferences, notes })} loading={busy} disabled={busy}>
              {t('prefs.save')}
            </Button>
            <Button variant="secondary" onClick={() => setEditing(false)} disabled={busy}>
              {t('prefs.cancel')}
            </Button>
            <Button variant="secondary" onClick={() => setConfirmForget(true)} disabled={busy} className="text-loss">
              {t('prefs.forget')}
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmForget}
        title={t('prefs.forgetTitle')}
        description={t('prefs.forgetBody')}
        confirmLabel={t('prefs.forgetConfirm')}
        busy={busy}
        onCancel={() => setConfirmForget(false)}
        onConfirm={() => {
          setConfirmForget(false)
          void forget()
        }}
      />
    </Card>
  )
}
