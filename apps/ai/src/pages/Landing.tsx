import { Link, Navigate } from "react-router-dom"
import { useAuth } from "../lib/useAuth"
import { Card, AdSlot } from "../components/ui"
import { HERO, PRODUCT_PILLARS, developerSnippet } from "../lib/landing"
import { STARTER_CREDITS } from "../lib/starter"
import { typicalQuestions } from "../lib/chat-mobile"
import { trustSummary } from "../lib/trust"

export default function Landing() {
  const { user, loading } = useAuth()

  // If logged in, redirect to Dashboard (Home)
  if (user && !loading) {
    return <Navigate to="/dashboard" replace />
  }

  const starterQuestions = typicalQuestions(STARTER_CREDITS)

  return (
    <div className="min-h-screen bg-bg flex flex-col">
      {/* Hero: one proposition, one primary action */}
      <section className="px-4 pt-10 pb-8 text-center sm:pt-16 sm:pb-10">
        <p className="mb-3 text-sm font-medium uppercase tracking-[0.14em] text-accent">{HERO.eyebrow}</p>
        <h1 className="mx-auto max-w-3xl text-3xl font-bold leading-tight tracking-tight text-content sm:text-4xl md:text-5xl">
          {HERO.headline}
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-muted sm:text-lg">
          {HERO.subhead}
        </p>
        <div className="mx-auto mt-8 flex w-full max-w-sm flex-col gap-3 sm:max-w-none sm:flex-row sm:justify-center">
          <Link to={HERO.primaryCta.href} className="btn-primary flex min-h-[48px] items-center justify-center px-8 text-sm font-medium">
            {HERO.primaryCta.label} →
          </Link>
          <Link
            to={HERO.secondaryCta.href}
            className="flex min-h-[48px] items-center justify-center rounded-lg border border-line px-6 text-sm text-content transition-colors hover:bg-surface-2"
          >
            {HERO.secondaryCta.label}
          </Link>
        </div>
        <p className="mt-4 text-sm text-muted">
          New accounts start with {STARTER_CREDITS.toLocaleString('en-US')} credits — roughly {starterQuestions} questions. No card required.
        </p>
      </section>

      {/* The product: four concrete doors */}
      <section className="border-t border-line bg-surface/30" aria-labelledby="pillars-heading">
        <div className="mx-auto max-w-5xl px-4 py-12">
          <h2 id="pillars-heading" className="text-center text-xl font-bold text-content sm:text-2xl">
            What you can do here
          </h2>
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            {PRODUCT_PILLARS.map((pillar) => (
              <Link key={pillar.to} to={pillar.to} className="group block focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-bg rounded-xl">
                <Card className="flex h-full flex-col gap-2 p-5 transition-colors group-hover:border-accent/60">
                  <h3 className="text-base font-semibold text-content">{pillar.title}</h3>
                  <p className="flex-1 text-sm leading-relaxed text-muted">{pillar.body}</p>
                  <span className="mt-2 text-sm font-medium text-accent group-hover:underline" aria-hidden="true">
                    {pillar.cta} →
                  </span>
                </Card>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Developer proof: a real request, not a promise */}
      <section className="border-t border-line bg-bg" aria-labelledby="dev-heading">
        <div className="mx-auto max-w-5xl px-4 py-12">
          <div className="grid gap-6 md:grid-cols-2 md:items-center">
            <div>
              <h2 id="dev-heading" className="text-xl font-bold text-content sm:text-2xl">
                Drop-in for OpenAI-compatible clients
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-muted">
                Point your existing client at the Pool and keep your code. Same request shape, one key, and
                metering you can see in Usage. Chat Completions, Responses and Anthropic-style Messages are all served
                by the same gateway.
              </p>
              <Link to="/developers" className="mt-4 inline-flex min-h-[44px] items-center text-sm font-medium text-accent hover:underline">
                Full API reference →
              </Link>
            </div>
            <Card className="overflow-hidden p-0">
              <div className="border-b border-line px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted">
                chat/completions
              </div>
              <pre className="overflow-x-auto p-4 text-xs leading-relaxed text-content"><code>{developerSnippet()}</code></pre>
            </Card>
          </div>
        </div>
      </section>

      {/* Trust, stated plainly */}
      <section className="border-t border-line bg-surface/30" aria-labelledby="trust-heading">
        <div className="mx-auto max-w-3xl px-4 py-10 text-center">
          <h2 id="trust-heading" className="text-lg font-bold text-content sm:text-xl">
            Your data, handled honestly
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-muted">{trustSummary()}</p>
          <Link to="/trust" className="mt-4 inline-flex min-h-[44px] items-center text-sm font-medium text-accent hover:underline">
            Read how data is handled →
          </Link>
        </div>
      </section>

      {/* Ad slot - after the product story, never before it */}
      <section className="border-t border-line bg-bg py-4" aria-label="Advertisement">
        <div className="mx-auto max-w-4xl px-4">
          <AdSlot format="horizontal" className="mx-auto" />
        </div>
      </section>

      {/* Rewards: present, but demoted below the product story */}
      <section className="border-t border-line bg-bg">
        <div className="mx-auto max-w-4xl px-4 py-12">
          <div className="text-center">
            <h2 className="text-lg font-bold text-content sm:text-xl">How you earn credits</h2>
            <p className="mx-auto mt-2 max-w-lg text-sm text-muted">
              Running low? Check in daily, invite a friend, or play the arcade — all optional.
            </p>
          </div>
          <div className="mt-8 grid gap-4 sm:grid-cols-3">
            <div className="card p-5 text-center">
              <div className="text-accent text-2xl mb-2" aria-hidden="true">🔥</div>
              <h3 className="font-semibold text-content">Daily check-in</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Up to +50,000 base credits per UTC day; a shared daily cap may lower the base reward. Streak bonuses apply at days 7 and 30. Check-in and arcade bonus credits expire after 7 days.
              </p>
            </div>
            <div className="card p-5 text-center">
              <div className="text-gain text-2xl mb-2" aria-hidden="true">🤝</div>
              <h3 className="font-semibold text-content">Refer a friend</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Up to +500,000 credits each as your friend verifies and starts using the Pool.
              </p>
            </div>
            <div className="card p-5 text-center">
              <div className="text-accent text-2xl mb-2" aria-hidden="true">🎮</div>
              <h3 className="font-semibold text-content">Play the arcade</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Up to 61,000 credits a day through skill-based games.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="border-t border-line bg-surface/30">
        <div className="mx-auto max-w-3xl px-4 py-12 text-center">
          <h2 className="text-xl font-bold text-content sm:text-2xl">Try it with the balance you already get</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted">
            {STARTER_CREDITS.toLocaleString('en-US')} credits on signup — no card, no commitment.
          </p>
          <Link to="/chat" className="btn-primary mt-6 inline-flex min-h-[48px] items-center justify-center px-8 text-sm font-medium">
            Start a chat →
          </Link>
        </div>
      </section>

      {/* Support Section */}
      <section className="border-t border-line bg-bg">
        <div className="mx-auto max-w-4xl px-4 py-10 text-center">
          <div className="inline-flex flex-wrap items-center justify-center gap-2 px-4 py-3 bg-surface-2 rounded-full">
            <span className="text-muted text-sm">Need help?</span>
            <a
              href="mailto:help@hasit.in"
              className="text-accent font-medium hover:text-accent-hover underline decoration-dotted inline-flex min-h-[44px] items-center px-1"
              onClick={(e) => e.stopPropagation()}
            >
              help@hasit.in
            </a>
            <span className="text-muted text-sm">• We usually respond within 2 hours</span>
          </div>
        </div>
      </section>
    </div>
  )
}
