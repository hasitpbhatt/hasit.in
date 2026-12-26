/** Plain-language terms and answers for the optional HP pilot. */
export default function HpGuidance() {
  return (
    <section className="card p-4" aria-labelledby="hp-guidance-title">
      <h2 id="hp-guidance-title" className="text-lg font-semibold">Hasit Points guide</h2>
      <div className="mt-3 grid gap-3 text-sm md:grid-cols-2">
        <details className="rounded-lg border border-line bg-surface-2 p-3">
          <summary className="cursor-pointer font-medium text-content">HP terms</summary>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-muted">
            <li>HP is a separate points balance, not TRX or FaucetPay money.</li>
            <li>Conversion is optional, irreversible, and requires verified sign-in.</li>
            <li>Local receipts do not confirm FaucetPay provider payout status.</li>
            <li>Fitness reward scrip and fitness balances are not merged with HP.</li>
          </ul>
        </details>
        <details className="rounded-lg border border-line bg-surface-2 p-3">
          <summary className="cursor-pointer font-medium text-content">HP FAQ</summary>
          <div className="mt-2 flex flex-col gap-2 text-muted">
            <p><strong className="text-content">Do I need an account to claim TRX?</strong><br />No. Claims and HP earning stay anonymous.</p>
            <p><strong className="text-content">Can I recover HP on another device?</strong><br />Yes. Link the current wallet after verified sign-in, then select it from the recovery wallet menu.</p>
            <p><strong className="text-content">Where can I spend converted credits?</strong><br />Use the existing AI chat; the conversion receipt links directly there.</p>
          </div>
        </details>
      </div>
    </section>
  )
}
