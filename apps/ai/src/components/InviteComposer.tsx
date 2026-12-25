import { useState } from 'react'
import { Card } from './ui'
import { useHaptics } from '../lib/useHaptics'

interface InviteComposerProps {
  link: string
}

const templates = [
  {
    platform: 'twitter',
    label: 'X (Twitter)',
    icon: '𝕏',
    text: (link: string) => `Just found Hasit AI — free AI chat + earn credits for daily check-ins. Join me: ${link}`,
    color: 'hover:bg-black hover:text-white',
  },
  {
    platform: 'discord',
    label: 'Discord',
    icon: '🎮',
    text: (link: string) => `Free AI models on Hasit AI. Earn up to 500k credits each through referral milestones. ${link}`,
    color: 'hover:bg-[#5865F2] hover:text-white',
  },
  {
    platform: 'linkedin',
    label: 'LinkedIn',
    icon: '💼',
    text: (link: string) => `Discovered Hasit AI — free AI chat with credit rewards. Check it out: ${link}`,
    color: 'hover:bg-[#0A66C2] hover:text-white',
  },
  {
    platform: 'email',
    label: 'Email',
    icon: '✉️',
    text: (link: string) => `Hey, check out Hasit AI — free AI models, daily check-in rewards, and referral bonuses. Join me: ${link}`,
    color: 'hover:bg-[#EA4335] hover:text-white',
    isMailto: true,
  },
  {
    platform: 'sms',
    label: 'SMS',
    icon: '💬',
    text: (link: string) => `Free AI chat + earn credits: ${link}`,
    color: 'hover:bg-[#25D366] hover:text-white',
    isSms: true,
  },
  {
    platform: 'copy',
    label: 'Copy link',
    icon: '🔗',
    text: (link: string) => link,
    color: 'hover:bg-surface-2',
    isCopy: true,
  },
]

export default function InviteComposer({ link }: InviteComposerProps) {
  const { pulse } = useHaptics()
  const [copied, setCopied] = useState<string | null>(null)

  const showFeedback = (value: string) => {
    setCopied(value)
    setTimeout(() => setCopied((current) => (current === value ? null : current)), 2500)
  }

  const handleShare = async (template: typeof templates[0]) => {
    try {
      if (template.isCopy) {
        await navigator.clipboard.writeText(link)
        showFeedback('copy')
        pulse('referral')
      } else if (template.isMailto) {
        const params = new URLSearchParams({
          subject: 'Free AI chat + earn credits',
          body: template.text(link),
        })
        window.location.href = `mailto:?${params.toString()}`
      } else if (template.isSms) {
        window.location.href = `sms:?body=${encodeURIComponent(template.text(link))}`
      } else if (template.platform === 'discord') {
        // Discord has no web compose intent; copy the invite text to paste there.
        await navigator.clipboard.writeText(template.text(link))
        showFeedback('discord')
        pulse('referral')
      } else if (template.platform === 'linkedin') {
        const url = `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(link)}`
        window.open(url, '_blank', 'noopener,noreferrer,width=550,height=420')
      } else {
        const url = `https://twitter.com/intent/tweet?text=${encodeURIComponent(template.text(link))}`
        window.open(url, '_blank', 'noopener,noreferrer,width=550,height=420')
      }
      if (typeof window !== 'undefined' && (window as any).gtag) {
        (window as any).gtag('event', 'referral_share', { platform: template.platform })
      }
    } catch {
      showFeedback('error')
    }
  }

  return (
    <Card className="p-4 space-y-3">
      <h4 className="font-medium flex items-center gap-2">
        <span className="text-sm" aria-hidden="true">📤</span>
        Share your invite link
      </h4>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {templates.map((t) => (
          <button
            key={t.platform}
            type="button"
            onClick={() => handleShare(t)}
            className={`flex flex-col items-center gap-1.5 px-3 py-2.5 rounded-lg border border-line text-xs transition-colors ${t.color} ${copied === t.platform ? 'bg-accent/20 border-accent' : ''}`}
            aria-label={`Share via ${t.label}`}
          >
            <span className="text-[18px]" aria-hidden="true">{t.icon}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </div>
      {copied && (
        <p role="status" className={`text-center text-xs ${copied === 'error' ? 'text-loss' : 'text-gain'}`}>
          {copied === 'error'
            ? 'Copy failed — select the link manually.'
            : copied === 'discord'
              ? 'Copied for Discord — paste it in a server or DM.'
              : 'Copied to clipboard!'}
        </p>
      )}
      <p className="text-center text-xs text-muted">
        Your link: <code className="num break-all">{link}</code>
      </p>
    </Card>
  )
}
