export type LinkedHpWallet = {
  id: string
  balance_hp: number
  linked_at: number
}

type Props = {
  linkedWallets: LinkedHpWallet[]
  selectedWalletId: string
  hasBrowserWallet: boolean
  onSelect: (id: string) => void
  onLink: () => void
  linking?: boolean
  message?: string
}

function format(value: number): string {
  return Number.isFinite(value) ? Math.trunc(value).toLocaleString('en-US') : '0'
}

/** Recovery controls are deliberately separate from the conversion form. */
export default function HpWalletRecovery({
  linkedWallets,
  selectedWalletId,
  hasBrowserWallet,
  onSelect,
  onLink,
  linking = false,
  message = '',
}: Props) {
  if (!hasBrowserWallet && linkedWallets.length === 0) return null
  const selectedValue = selectedWalletId || (!hasBrowserWallet ? linkedWallets[0]?.id ?? '' : '')
  const total = linkedWallets.reduce((sum, wallet) => sum + wallet.balance_hp, 0)

  return (
    <div className="mt-3 rounded-lg border border-line bg-surface-2 p-3">
      {linkedWallets.length > 0 && (
        <div>
          <label className="flex flex-col gap-1 text-xs font-medium uppercase tracking-wide text-muted">
            Recovery wallet
            <select
              className="input num mt-1 normal-case tracking-normal"
              value={selectedValue}
              onChange={(event) => onSelect(event.target.value)}
              aria-label="Recovery wallet"
            >
              {hasBrowserWallet && <option value="">Current browser wallet</option>}
              {linkedWallets.map((wallet, index) => (
                <option key={wallet.id} value={wallet.id}>
                  Wallet {index + 1} · {format(wallet.balance_hp)} HP
                </option>
              ))}
            </select>
          </label>
          <p className="mt-2 text-xs text-muted">Total linked HP: <strong className="text-content">{format(total)} HP</strong></p>
        </div>
      )}
      {hasBrowserWallet && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-secondary min-h-[44px] px-3"
            onClick={onLink}
            disabled={linking}
          >
            {linking ? 'Linking…' : 'Link current wallet'}
          </button>
          <p className="text-xs text-muted">Keeps this wallet recoverable after you sign in on another device.</p>
        </div>
      )}
      {message && <p role="status" className="mt-2 text-xs text-gain">{message}</p>}
    </div>
  )
}
