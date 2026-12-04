import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AIUsageMeter } from '../components/ai/AIUsageMeter'
import { PreferencesPanel } from '../components/PreferencesPanel'
import { VegProteinCalculator } from '../components/nutrition/VegProteinCalculator'
import { Button, Card, Textarea } from '../components/ui'
import { Icon } from '../components/icons'
import { Alert } from '../components/feedback'
import { AI_COACH_LIMIT, aiExhausted } from '../lib/aiUsage'
import { ApiError, api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useEntitlement } from '../lib/useEntitlement'
import { useLocale } from '../i18n'
import type { TranslationKey } from '../i18n/en'
import type { CoachMessage, Preferences, ScanQuota, FitnessProfile, Streak } from '../lib/types'

const STARTERS: TranslationKey[] = [
  'coach.starter1',
  'coach.starter2',
  'coach.starter3',
  'coach.starter4',
]

export default function Coach() {
  const { user, loading } = useAuth()
  const entitlement = useEntitlement(user?.id)
  const { t } = useLocale()
  const [messages, setMessages] = useState<CoachMessage[]>([])
  const [input, setInput] = useState('')
  const [quota, setQuota] = useState<ScanQuota | null>(null)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [preferences, setPreferences] = useState<Preferences | null>(null)
  const [grounding, setGrounding] = useState<{ logsDays: number; proteinTarget: number; streak: number } | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [showPreferences, setShowPreferences] = useState(false)
  const [showVegProtein, setShowVegProtein] = useState(false)
  const [starterIndex, setStarterIndex] = useState(0)
  const endRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  // Close menu on outside click or Escape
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

  // Ghost text rotation for empty state
  useEffect(() => {
    if (messages.length === 0 && STARTERS.length > 0) {
      const interval = setInterval(() => {
        setStarterIndex((prev) => (prev + 1) % STARTERS.length)
      }, 3000)
      return () => clearInterval(interval)
    }
  }, [messages.length])

  useEffect(() => {
    if (!user) return
    let active = true
    api.get<{ quota: ScanQuota; configured: boolean }>('/fitness/coach/quota')
      .then((result) => {
        if (!active) return
        setQuota(result.quota)
        setConfigured(result.configured)
      })
      .catch(() => {
        // The meter is advisory; the chat endpoint remains authoritative.
      })
    api.get<{ preferences: Preferences | null }>('/fitness/preferences')
      .then((result) => {
        if (!active) return
        setPreferences(result.preferences)
      })
      .catch(() => {
        // Personalization is optional; the coach works without it.
      })
    // Fetch grounding data for footer
    Promise.all([
      api.get<{ profile: FitnessProfile }>('/fitness/profile'),
      api.get<{ streaks: Streak | null }>('/fitness/streaks'),
    ])
      .then(([profileRes, streakRes]) => {
        if (!active) return
        const profile = profileRes.profile
        const streak = streakRes.streaks
        if (profile && streak) {
          // Calculate days of logs (approximate from streak or use a fixed 7)
          setGrounding({
            logsDays: 7, // Could be enhanced to fetch actual log count
            proteinTarget: profile.protein_target_g ?? 150,
            streak: streak.current_streak ?? 0,
          })
        }
      })
      .catch(() => {
        // Grounding is best-effort
      })
    return () => {
      active = false
    }
  }, [user])

  // Scroll the transcript, not the page: on a phone the page itself must stay
  // still so the composer never moves.
  useEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [messages, sending])

  if (loading) {
    return (
      <div className="flex flex-col gap-4" role="status" aria-label="Loading coach">
        <div className="h-16 animate-pulse rounded-xl border border-line bg-surface" />
        <div className="h-96 animate-pulse rounded-xl border border-line bg-surface" />
      </div>
    )
  }

  if (!user) {
    return (
      <Card className="mx-auto max-w-md p-8 text-center">
        <h1 className="text-lg font-semibold text-content">{t('coach.title')}</h1>
        <p className="mt-2 text-[13px] text-muted">{t('coach.signInBody')}</p>
        <Link to="/login" className="btn-primary mt-4 inline-flex">
          Sign in with Google
        </Link>
      </Card>
    )
  }

  if (entitlement !== null && !entitlement.features.ai_tools) {
    return (
      <div className="mx-auto max-w-2xl">
        <Card className="p-8 text-center">
          <p className="text-[11px] uppercase tracking-wide text-muted">{t('coach.plusFeature')}</p>
          <h1 className="mt-1 text-xl font-semibold text-content">{t('coach.paywallTitle')}</h1>
          <p className="mx-auto mt-2 max-w-md text-[13px] text-muted">
            Ask your coach to enable access. Manual logging, goals, meal plans, habits, and the
            food database stay free.
          </p>
          <Link to="/dashboard" className="btn-primary mt-5 inline-flex">
            Back to dashboard
          </Link>
        </Card>
      </div>
    )
  }

  const blocked = aiExhausted(quota) || configured === false
  const remaining = quota ? Math.max(0, quota.limit - quota.used) : null

  const ask = async (question: string) => {
    const trimmed = question.trim()
    if (!trimmed || sending) return
    if (blocked) {
      setError(configured === false ? t('coach.unavailable') : t('coach.exhausted'))
      return
    }
    const previous = messages
    const outgoing: CoachMessage[] = [...previous, { role: 'user', content: trimmed }]
    setMessages(outgoing)
    setInput('')
    setError(null)
    setSending(true)
    try {
      const result = await api.post<{ reply: string; quota: ScanQuota }>('/fitness/coach', {
        messages: outgoing,
      })
      setMessages([...outgoing, { role: 'assistant', content: result.reply }])
      setQuota(result.quota)
      // The coach may have learned a new preference from this exchange. Ask the
      // server to distil it - it only spends an AI call when the message
      // actually carried a diet or allergy.
      const transcript = [...outgoing, { role: 'assistant', content: result.reply }]
      void api
        .post<{ updated: boolean; preferences: Preferences | null }>('/fitness/preferences/extract', {
          messages: transcript,
        })
        .then((extracted) => {
          if (extracted.updated) setPreferences(extracted.preferences)
        })
        .catch(() => {
          // Learning is best-effort; never block the conversation on it.
        })
    } catch (err) {
      setMessages(previous)
      setInput(trimmed)
      if (err instanceof ApiError && err.status === 429) {
        setQuota({ used: AI_COACH_LIMIT, limit: AI_COACH_LIMIT })
        setError(t('coach.exhausted'))
      } else if (err instanceof ApiError && err.code === 'out_of_credits') {
        setError(t('coach.outOfCredits'))
      } else {
        setError(err instanceof ApiError ? err.message : 'The coach could not answer. Please try again.')
      }
    } finally {
      setSending(false)
    }
  }

  const clear = () => {
    setMessages([])
    setInput('')
    setError(null)
    inputRef.current?.focus()
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-content">{t('coach.title')}</h1>
          <p className="mt-0.5 text-[13px] text-muted">{t('coach.subtitle')}</p>
        </div>
        <div className="relative" ref={menuRef}>
          <Button variant="secondary" size="sm" onClick={() => setMenuOpen(!menuOpen)}>
            <Icon name="more-horizontal" size={18} />
          </Button>
          {menuOpen && (
            <div
              className="absolute right-0 top-full mt-1 min-w-[180px] rounded-lg border border-line bg-surface shadow-lg py-1 z-10"
              role="menu"
            >
              <button
                type="button"
                onClick={() => { clear(); setMenuOpen(false); }}
                disabled={messages.length === 0 || sending}
                className="w-full px-3 py-2 text-left text-[13px] text-content hover:bg-surface-2 disabled:opacity-40 disabled:cursor-not-allowed"
                role="menuitem"
              >
                {t('coach.clear')}
              </button>
              <button
                type="button"
                onClick={() => { setShowPreferences(true); setMenuOpen(false); }}
                className="w-full px-3 py-2 text-left text-[13px] text-content hover:bg-surface-2"
                role="menuitem"
              >
                {t('coach.preferences')}
              </button>
              <div className="border-t border-line my-1" />
              <button
                type="button"
                onClick={() => { setShowVegProtein(true); setMenuOpen(false); }}
                className="w-full px-3 py-2 text-left text-[13px] text-content hover:bg-surface-2"
                role="menuitem"
              >
                {t('vegProtein.title')}
              </button>
            </div>
          )}
        </div>
      </div>

      {error && <Alert tone="danger" onDismiss={() => setError(null)}>{error}</Alert>}

      <Card className="chat-frame flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
          <span className="flex items-center gap-1.5 text-[12px] font-medium text-content">
            <Icon name="sparkles" size={15} className="text-accent" />
            {t('coach.label')}
          </span>
          {remaining !== null && (
            <span className="num text-[11px] text-muted">
              {t('coach.messagesLeft', { remaining, limit: quota?.limit ?? 0 })}
            </span>
          )}
        </div>

        <div
          ref={logRef}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4"
          role="log"
          aria-live="polite"
          aria-relevant="additions"
        >
          {messages.length === 0 && !sending ? (
            <div className="flex h-full flex-col justify-center gap-3 py-4">
              <div className="text-center">
                <p className="text-[14px] font-medium text-content">{t('coach.emptyTitle')}</p>
                <p className="mt-1 text-[12px] text-muted">
                  {t('coach.emptyBody')}
                </p>
              </div>
              <div className="text-center py-4">
                <p className="text-[13px] text-muted/60 italic transition-opacity duration-500" aria-hidden="true">
                  {t(STARTERS[starterIndex])}
                </p>
              </div>
            </div>
          ) : (
            messages.map((message, index) => (
              <div
                key={`${message.role}-${index}`}
                className={
                  message.role === 'user'
                    ? 'ml-auto max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-accent px-3.5 py-2.5 text-[13px] text-accent-fg'
                    : 'mr-auto max-w-[92%] whitespace-pre-wrap rounded-2xl rounded-bl-md border border-line bg-surface-2 px-3.5 py-2.5 text-[13px] text-content'
                }
              >
                {message.content}
                {message.role === 'assistant' && grounding && (
                  <div className="mt-2 flex items-center gap-1.5 text-[10px] text-muted">
                    <span aria-hidden="true">📊</span>
                    <span>{t('coach.groundedIn', { days: grounding.logsDays, protein: grounding.proteinTarget, streak: grounding.streak })}</span>
                  </div>
                )}
              </div>
            ))
          )}
          {sending && (
            <div className="mr-auto flex items-center gap-2 rounded-2xl rounded-bl-md border border-line bg-surface-2 px-3.5 py-2.5 text-[12px] text-muted">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" aria-hidden="true" />
              {t('coach.sending')}
            </div>
          )}
          <div ref={endRef} />
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault()
            void ask(input)
          }}
          className="border-t border-line p-3"
        >
          <label htmlFor="coach-question" className="sr-only">{t('coach.askTheCoach')}</label>
          <Textarea
            id="coach-question"
            ref={inputRef}
            rows={2}
            value={input}
            maxLength={2000}
            disabled={sending || blocked}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                void ask(input)
              }
            }}
            placeholder={t('coach.placeholder')}
          />
          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="hidden text-[11px] text-muted sm:inline">
              {t('coach.enterHint')}
            </span>
            <Button type="submit" loading={sending} disabled={blocked || input.trim().length === 0} className="ml-auto">
              {t('coach.ask')}
            </Button>
          </div>
        </form>
      </Card>

      <AIUsageMeter
        quota={quota}
        configured={configured}
        label={t('coach.usageLabel')}
        note={t('coach.quotaNote')}
        exhaustedMessage={t('coach.exhausted')}
        unavailableMessage={t('coach.unavailable')}
      />

      {showPreferences && (
        <PreferencesPanel
          preferences={preferences}
          onChange={setPreferences}
          onClose={() => setShowPreferences(false)}
        />
      )}

      {showVegProtein && (
        <VegProteinCalculator onClose={() => setShowVegProtein(false)} />
      )}
    </div>
  )
}
