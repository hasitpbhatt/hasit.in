import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Button, Card } from './ui'
import { useHaptics } from '../lib/useHaptics'

const ONBOARDING_DONE_KEY = 'freellm_earn_onboarding_done'

const steps = [
  {
    id: 'checkin',
    title: 'Daily check-in',
    description: 'Tap once a day → up to +50,000 base credits (shared daily cap). Streak bonuses at day 7 (+500k) and day 30 (+2M).',
    cta: 'Check in now',
    highlight: 'today-section',
  },
  {
    id: 'arcade',
    title: 'Arcade games',
    description: 'Skill-based earnings: Typing 3×/day (up to 10k/play), Memory 2×/day (up to 12k/play). Play both → +7k clear bonus.',
    cta: 'Play Arcade',
    highlight: 'arcade-panel',
  },
  {
    id: 'referral',
    title: 'Invite friends',
    description: 'Share your link. You both earn up to 500,000 credits across milestones: 50k verified signup, 25k first check-in, 200k at 7 days, 225k at 200k Pool tokens.',
    cta: 'Copy link',
    highlight: 'referral-section',
  },
] as const

const FOCUSABLE_SELECTOR = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

interface EarnOnboardingProps {
  onComplete: () => void
  onSkip: () => void
  onAction?: (stepId: (typeof steps)[number]['id']) => void
  referralLink?: string
}

export default function EarnOnboarding({ onComplete, onSkip, onAction, referralLink }: EarnOnboardingProps) {
  const { pulse } = useHaptics()
  const panelRef = useRef<HTMLDivElement>(null)
  const [stepIndex, setStepIndex] = useState(0)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    const done = localStorage.getItem(ONBOARDING_DONE_KEY)
    if (done) {
      setDismissed(true)
      onSkip()
    }
  }, [onSkip])

  useEffect(() => {
    if (dismissed) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panelRef.current?.focus()
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [dismissed])

  if (dismissed) return null

  const step = steps[stepIndex]
  const isLast = stepIndex === steps.length - 1

  const handleNext = () => {
    pulse('checkin')
    if (isLast) {
      localStorage.setItem(ONBOARDING_DONE_KEY, 'true')
      setDismissed(true)
      onComplete()
    } else {
      setStepIndex((i) => i + 1)
    }
  }

  const handleAction = () => {
    if (step.id === 'referral' && referralLink && navigator.clipboard) {
      void navigator.clipboard.writeText(referralLink).catch(() => {})
    }
    setDismissed(true)
    onAction?.(step.id)
  }

  const handleSkip = () => {
    localStorage.setItem(ONBOARDING_DONE_KEY, 'true')
    setDismissed(true)
    onSkip()
  }

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      handleSkip()
      return
    }
    if (e.key !== 'Tab' || !panelRef.current) return
    const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      .filter((element) => element.offsetParent !== null)
    if (focusable.length === 0) {
      e.preventDefault()
      panelRef.current.focus()
      return
    }
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4 bg-black/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      onKeyDown={handleKeyDown}
    >
      <div ref={panelRef} tabIndex={-1} className="my-auto w-full max-w-md outline-none">
        <Card className="animate-slide-up">
          <div className="space-y-6 p-6">
          <div className="flex items-center justify-between">
            <h2 id="onboarding-title" className="text-lg font-semibold">Welcome to Earn</h2>
            <button
              type="button"
              onClick={handleSkip}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-content"
              aria-label="Skip onboarding"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Progress dots */}
          <div className="flex items-center justify-center gap-2" aria-label={`Step ${stepIndex + 1} of ${steps.length}`}>
            {steps.map((_, i) => (
              <span
                key={i}
                className={`h-2 w-2 rounded-full transition-colors ${i <= stepIndex ? 'bg-accent' : 'bg-surface-3'}`}
                aria-hidden="true"
              />
            ))}
          </div>

          <div className="space-y-3 text-center">
            <div className="text-[28px]" aria-hidden="true">
              {step.id === 'checkin' && '🔥'}
              {step.id === 'arcade' && '🎮'}
              {step.id === 'referral' && '👥'}
            </div>
            <h3 className="text-xl font-semibold">{step.title}</h3>
            <p className="text-sm text-muted">{step.description}</p>
          </div>

          <div className="flex flex-col gap-3">
            <Button className="w-full" onClick={handleAction} variant="primary">
              {step.cta}
            </Button>
            {isLast ? (
              <Button variant="ghost" onClick={handleNext} className="w-full">
                Got it — start earning
              </Button>
            ) : (
              <Button variant="secondary" onClick={handleNext} className="w-full">
                Next
              </Button>
            )}
          </div>

          <p className="text-center text-xs text-muted">
            {stepIndex + 1} of {steps.length} • <button type="button" onClick={handleSkip} className="min-h-[44px] text-accent hover:underline">Skip</button>
          </p>
          </div>
        </Card>
      </div>
    </div>
  )
}
