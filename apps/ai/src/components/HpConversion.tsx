import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError } from '../lib/api'
import { loginHref } from '../lib/login-redirect'
import type { User } from '../lib/types'
import { Button, Card, ConfirmModal } from './ui'
import HpActivity, { type HpActivityEvent } from './HpActivity'
import HpWalletRecovery, { type LinkedHpWallet } from './HpWalletRecovery'
import HpConversionSuccess from './HpConversionSuccess'
import HpGuidance from './HpGuidance'

type Preview = {
  wallet: boolean
  hp_balance: number
  ai_credits_per_hp: number
}

type ActivityResponse = {
  wallet: boolean
  hp_balance: number
  events: HpActivityEvent[]
}

type LinkedOverview = {
  wallets: LinkedHpWallet[]
  hp_balance: number
}

type ConversionResponse = {
  ok: true
  redemption: { id: string; hp_amount: number; ai_credits: number }
  hp_balance: number
  ai_balance: number
  already_redeemed: boolean
}

type Props = {
  user: User | null
  onConverted?: () => void | Promise<void>
}

function newRetryKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `hp-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function wholeNumber(value: string): number | null {
  if (!/^\d+$/.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

function creditsForHp(hpAmount: number, rate: number): number | null {
  if (!Number.isSafeInteger(rate) || rate <= 0) return null
  const credits = BigInt(hpAmount) * BigInt(rate)
  return credits <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(credits) : null
}

/**
 * HP is visible without an AI session because the wallet is an anonymous,
 * shared HttpOnly cookie. Google sign-in is only offered when the user chooses
 * the optional AI redemption path.
 */
export default function HpConversion({ user, onConverted }: Props) {
  const signedInUserId = user?.id ?? null
  const [preview, setPreview] = useState<Preview | null>(null)
  const [linkedWallets, setLinkedWallets] = useState<LinkedHpWallet[]>([])
  const [selectedWalletId, setSelectedWalletId] = useState('')
  const [amount, setAmount] = useState('')
  const [retryKey, setRetryKey] = useState(newRetryKey)
  const [busy, setBusy] = useState(false)
  const [linking, setLinking] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [recoveryError, setRecoveryError] = useState('')
  const [linkMessage, setLinkMessage] = useState('')
  const [activity, setActivity] = useState<ActivityResponse | null>(null)
  const [activityLoading, setActivityLoading] = useState(true)
  const [activityError, setActivityError] = useState('')
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; message: string } | null>(null)
  const [lastConversion, setLastConversion] = useState<{
    hpAmount: number
    aiCredits: number
    aiBalance: number
    alreadyRedeemed: boolean
  } | null>(null)

  const loadWallet = useCallback(async () => {
    setLoadError('')
    setRecoveryError('')
    const requests: [Promise<Preview>, Promise<LinkedOverview | null>] = [
      api.get<Preview>('/hp/conversion'),
      signedInUserId ? api.get<LinkedOverview>('/hp/wallet') : Promise.resolve(null),
    ]
    const [previewResult, overviewResult] = await Promise.allSettled(requests)
    if (previewResult.status === 'fulfilled') {
      setPreview(previewResult.value)
    } else {
      setLoadError('The HP wallet could not be loaded. Your TRX claim is not affected; try again shortly.')
    }
    if (!signedInUserId) {
      setLinkedWallets([])
      setSelectedWalletId('')
    } else if (overviewResult.status === 'fulfilled' && overviewResult.value) {
      setLinkedWallets(overviewResult.value.wallets)
    } else {
      setLinkedWallets([])
      setRecoveryError('Linked wallets could not be loaded. You can still use the wallet in this browser.')
    }
  }, [signedInUserId])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- wallet state is external session state
    void loadWallet()
  }, [loadWallet])

  const selectedLinkedWallet = linkedWallets.find((wallet) => wallet.id === selectedWalletId)
  const recoveryWallet = !preview?.wallet && linkedWallets.length > 0 ? linkedWallets[0] : undefined
  const activeLinkedWallet = selectedLinkedWallet ?? recoveryWallet
  const activeWalletId = activeLinkedWallet?.id ?? ''
  const activeBalance = activeLinkedWallet
    ? activeLinkedWallet.balance_hp
    : preview?.wallet ? preview.hp_balance : 0
  const activePreview: Preview | null = preview || activeLinkedWallet
    ? {
        wallet: Boolean(preview?.wallet || activeLinkedWallet),
        hp_balance: activeBalance,
        ai_credits_per_hp: preview?.ai_credits_per_hp ?? 1,
      }
    : null

  useEffect(() => {
    // Reset the form only when the selected wallet or its balance changes.
    // oxlint-disable-next-line react/set-state-in-effect -- synchronizing external wallet state
    setAmount(String(activeBalance))
    setRetryKey(newRetryKey())
    setConfirmOpen(false)
  }, [activeWalletId, activeBalance])

  const loadActivity = useCallback(async () => {
    setActivityLoading(true)
    setActivityError('')
    setActivity(null)
    try {
      const path = signedInUserId && activeWalletId
        ? `/hp/linked/activity?wallet_id=${encodeURIComponent(activeWalletId)}`
        : '/hp/activity'
      const data = await api.get<ActivityResponse>(path)
      setActivity(data)
    } catch {
      setActivityError('HP activity could not be loaded. Your wallet and TRX claim are not affected.')
    } finally {
      setActivityLoading(false)
    }
  }, [signedInUserId, activeWalletId])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- activity is external session state
    void loadActivity()
  }, [loadActivity])

  const hpAmount = wholeNumber(amount)
  const rate = activePreview?.ai_credits_per_hp ?? 1
  const credits = hpAmount !== null && activePreview ? creditsForHp(hpAmount, rate) : null
  const validAmount = hpAmount !== null
    && hpAmount <= (activePreview?.hp_balance ?? 0)
    && credits !== null
    && Number.isSafeInteger(credits)
  const confirmationMessage = hpAmount !== null && credits !== null
    ? `Convert ${hpAmount.toLocaleString('en-US')} HP to ${credits.toLocaleString('en-US')} AI credits? This debits HP from the selected wallet and cannot be undone.`
    : 'Review the HP amount and AI credit total before continuing.'

  function selectWallet(id: string) {
    const wallet = linkedWallets.find((row) => row.id === id)
    setSelectedWalletId(id)
    setAmount(String(wallet?.balance_hp ?? preview?.hp_balance ?? 0))
    setRetryKey(newRetryKey())
    setStatus(null)
    setConfirmOpen(false)
  }

  async function linkWallet() {
    if (!user || !preview?.wallet || linking) return
    setLinking(true)
    setLinkMessage('')
    setStatus(null)
    try {
      const result = await api.post<{ already_linked: boolean }>('/hp/wallet/link', {})
      setLinkMessage(result.already_linked ? 'This wallet is already linked to your account.' : 'Wallet linked. It is now available for recovery.')
      await loadWallet()
    } catch (error) {
      setStatus({
        kind: 'err',
        message: error instanceof ApiError ? error.message : 'Could not link this wallet. Try again.',
      })
    } finally {
      setLinking(false)
    }
  }

  function requestConversion(event: FormEvent) {
    event.preventDefault()
    if (!activePreview?.wallet || !user || !validAmount || hpAmount === null || credits === null || busy) return
    setLastConversion(null)
    setStatus(null)
    setConfirmOpen(true)
  }

  async function confirmConversion() {
    if (!activePreview?.wallet || !user || !validAmount || hpAmount === null || credits === null || busy) return
    const conversionWalletId = activeLinkedWallet?.id
    setBusy(true)
    setLastConversion(null)
    setStatus(null)
    try {
      let data: ConversionResponse
      try {
        data = await api.post<ConversionResponse>('/hp/convert', {
          hp_amount: hpAmount,
          idempotency_key: retryKey,
          ...(conversionWalletId ? { wallet_id: conversionWalletId } : {}),
        })
      } catch (error) {
        // Keep amount and retryKey unchanged so a network retry cannot double-spend.
        setConfirmOpen(false)
        setStatus({
          kind: 'err',
          message: error instanceof ApiError ? error.message : 'Could not convert HP. Retry with the same details.',
        })
        return
      }

      setConfirmOpen(false)
      if (conversionWalletId) {
        setLinkedWallets((current) => current.map((wallet) => wallet.id === conversionWalletId
          ? { ...wallet, balance_hp: data.hp_balance }
          : wallet))
      } else {
        setPreview((current) => current ? { ...current, hp_balance: data.hp_balance } : current)
      }
      setAmount(String(data.hp_balance))
      setRetryKey(newRetryKey())
      setLastConversion({
        hpAmount: data.redemption.hp_amount,
        aiCredits: data.redemption.ai_credits,
        aiBalance: data.ai_balance,
        alreadyRedeemed: data.already_redeemed,
      })
      setStatus(null)
      void loadWallet()
      void loadActivity()

      // A refresh failure is not a failed conversion. The server has already
      // committed the receipt; do not mislead the user or reuse a spent key.
      try {
        await onConverted?.()
      } catch {
        setStatus({
          kind: 'ok',
          message: 'Refresh the page if your AI balance looks stale.',
        })
      }
    } finally {
      setBusy(false)
    }
  }

  // Keep ai.hasit.in free of TRX/crypto jargon for users without an HP wallet.
  if (!loadError && !recoveryError && activePreview && !activePreview.wallet) {
    return null
  }

  return (
    <>
      <Card className="p-4" id="hp-conversion">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-accent">Hasit Points</p>
            <h2 className="mt-1 text-lg font-semibold" id="hp-conversion-title">Convert HP to AI credits</h2>
          </div>
          {activePreview?.wallet && <span className="num rounded-lg bg-surface-2 px-3 py-1 text-sm text-content">{activePreview.hp_balance.toLocaleString('en-US')} HP</span>}
        </div>

        {loadError && <p role="alert" className="mt-3 text-sm text-loss">{loadError} <button type="button" className="text-accent underline" onClick={() => void loadWallet()}>Retry</button></p>}
        {recoveryError && <p role="alert" className="mt-3 text-sm text-warn">{recoveryError}</p>}
        {!activePreview && !loadError && <p role="status" className="mt-3 text-sm text-muted">Loading your HP wallet…</p>}

        {activePreview && !activePreview.wallet && (
          <div className="mt-3">
            <p className="text-sm text-muted">Your anonymous HP wallet is created on the TRX faucet. Claims, referrals, and HP earning do not require Google sign-in.</p>
            <a href="https://trx.hasit.in/" className="btn-primary mt-3 inline-flex">Open TRX faucet</a>
          </div>
        )}

        {activePreview?.wallet && !user && (
          <div className="mt-3">
            <p className="text-sm text-muted">You have <strong className="text-content">{activePreview.hp_balance.toLocaleString('en-US')} HP</strong>. Sign in with Google only if you want to convert it to AI credits.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to={loginHref('/earn#hp-conversion')} className="btn-primary">Sign in to convert HP</Link>
              <a href="https://trx.hasit.in/" className="btn-secondary">Back to TRX</a>
            </div>
          </div>
        )}

        {activePreview?.wallet && user && (
          <div className="mt-3">
            <HpWalletRecovery
              linkedWallets={linkedWallets}
              selectedWalletId={activeWalletId}
              hasBrowserWallet={Boolean(preview?.wallet)}
              onSelect={selectWallet}
              onLink={() => { void linkWallet() }}
              linking={linking}
              message={linkMessage}
            />
            <p className="mt-3 text-sm text-muted">1 HP = <strong className="text-content">{rate.toLocaleString('en-US')} AI credit{rate === 1 ? '' : 's'}</strong>. Conversion is optional and separate from your TRX payout.</p>
            {user.email_verified !== 1 && <p role="alert" className="mt-2 text-sm text-warn">Verify your Google email before converting HP.</p>}
            <form className="mt-3 flex flex-col gap-3" onSubmit={requestConversion}>
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="text-xs font-medium uppercase tracking-wide text-muted">HP to convert</span>
                  <input
                    className="input num"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max={activePreview.hp_balance}
                    step="1"
                    required
                    value={amount}
                    disabled={busy || activePreview.hp_balance === 0}
                    onChange={(event) => {
                      setAmount(event.target.value)
                      setRetryKey(newRetryKey())
                      setStatus(null)
                      setConfirmOpen(false)
                    }}
                  />
                </label>
                <Button type="button" variant="secondary" disabled={busy || activePreview.hp_balance === 0} onClick={() => { setAmount(String(activePreview.hp_balance)); setRetryKey(newRetryKey()); setStatus(null); setConfirmOpen(false) }}>
                  Use all HP
                </Button>
                <Button type="submit" disabled={busy || !validAmount || activePreview.hp_balance === 0 || user.email_verified !== 1}>
                  {busy ? 'Converting…' : 'Review conversion'}
                </Button>
              </div>
              <p className="text-sm" aria-live="polite">
                {validAmount && credits !== null
                  ? <span className="text-gain">{hpAmount?.toLocaleString('en-US')} HP → {credits.toLocaleString('en-US')} AI credits</span>
                  : <span className="text-muted">Enter a whole HP amount up to your available balance.</span>}
              </p>
            </form>
            {lastConversion && (
              <HpConversionSuccess
                hpAmount={lastConversion.hpAmount}
                aiCredits={lastConversion.aiCredits}
                aiBalance={lastConversion.aiBalance}
                alreadyRedeemed={lastConversion.alreadyRedeemed}
              />
            )}
            {status && <p role={status.kind === 'err' ? 'alert' : 'status'} className={`mt-3 text-sm ${status.kind === 'ok' ? 'text-gain' : 'text-loss'}`}>{status.message}</p>}
          </div>
        )}
        <ConfirmModal
          isOpen={confirmOpen && hpAmount !== null && credits !== null}
          onClose={() => { if (!busy) setConfirmOpen(false) }}
          onConfirm={() => { void confirmConversion() }}
          title="Confirm HP conversion"
          message={confirmationMessage}
          confirmText="Convert HP"
          variant="primary"
          loading={busy}
          confirmDisabled={!validAmount || busy}
        />
      </Card>
      <HpGuidance />
      <HpActivity
        events={activity?.events ?? []}
        loading={activityLoading}
        error={activityError}
      />
    </>
  )
}
