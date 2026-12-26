import { Link } from 'react-router-dom'

type Props = {
  hpAmount: number
  aiCredits: number
  aiBalance: number
  alreadyRedeemed?: boolean
}

function format(value: number): string {
  return value.toLocaleString('en-US')
}

/** A receipt with a direct next step into the existing credit spending flow. */
export default function HpConversionSuccess({
  hpAmount,
  aiCredits,
  aiBalance,
  alreadyRedeemed = false,
}: Props) {
  return (
    <div className="mt-3 rounded-lg border border-gain/40 bg-gain/5 p-3" role="status">
      <p className="text-sm text-gain">
        {format(hpAmount)} HP converted to {format(aiCredits)} AI credits.
        {alreadyRedeemed && ' This receipt was already complete.'}
      </p>
      <p className="mt-1 text-sm text-muted">New AI balance: {format(aiBalance)} credits</p>
      <Link to="/chat" className="btn-primary mt-3 inline-flex min-h-[44px] items-center">
        Use AI credits in chat <span aria-hidden="true" className="ml-2">→</span>
      </Link>
    </div>
  )
}
