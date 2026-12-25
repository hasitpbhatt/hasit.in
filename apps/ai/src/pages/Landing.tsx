import { Link, Navigate } from "react-router-dom"
import { useAuth } from "../lib/useAuth"
import { Card, AdSlot } from "../components/ui"

export default function Landing() {
  const { user, loading } = useAuth()

  // If logged in, redirect to Dashboard (Home)
  if (user && !loading) {
    return <Navigate to="/dashboard" replace />
  }

  return (
    <div className="min-h-screen bg-bg flex flex-col">
      {/* Hero */}
      <section className="flex-1 flex flex-col items-center justify-center pt-10 pb-6 px-4 text-center">
        <p className="mb-3 text-sm font-medium uppercase tracking-[0.14em] text-accent">Hasit ecosystem · Create</p>
        <h1 className="text-4xl font-bold text-content mb-4 tracking-tight">
          Put AI to work on your ideas.
        </h1>
        <p className="text-lg text-muted mb-8 max-w-2xl mx-auto leading-relaxed">
          Chat with a shared pool of models, compare their strengths, and build with a compatible API. See usage costs before you send.
        </p>
        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <Link to="/chat" className="btn-primary px-8 py-3 text-sm font-medium">
            Start a chat →
          </Link>
          <Link to="/models" className="text-sm text-muted underline underline-offset-4 hover:text-content">
            See available models
          </Link>
          <Link to="/login" className="text-sm text-muted underline underline-offset-4 hover:text-content">
            Sign in with Google
          </Link>
        </div>
      </section>

      {/* Ad slot - Hero banner (auto-ads mode) */}
            <section className="border-t border-line bg-surface/30 py-4" aria-label="Advertisement">
              <div className="mx-auto max-w-4xl px-4">
                      <AdSlot format="horizontal" className="mx-auto" />
              </div>
            </section>

            {/* The Pool */}
      <section className="border-t border-line bg-surface/30">
        <div className="mx-auto max-w-4xl px-4 py-12">
          <Link to="/models" className="block group">
            <Card className="h-full overflow-hidden hover:scale-[1.02] transition-all duration-200 border-2 border-gain/40 bg-surface group-hover:border-gain/60">
              <div className="flex items-center justify-between border-b border-line px-6 py-4">
                <h2 className="text-sm font-semibold tracking-wide text-gain uppercase">
                  The Pool
                </h2>
              </div>
              <div className="p-6">
                <p className="text-sm text-muted mb-4">
                  Browse and use AI models
                </p>
                <div className="space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-gain rounded-full flex items-center justify-center text-white text-sm">
                      🔍
                    </div>
                    <span className="text-sm text-content">
                      Browse AI models in The Pool
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-gain rounded-full flex items-center justify-center text-white text-sm">
                      💬
                    </div>
                    <span className="text-sm text-content">
                      Chat directly from browser
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-gain rounded-full flex items-center justify-center text-white text-sm">
                      ⚡
                    </div>
                    <span className="text-sm text-content">
                      Pool billing, failover included
                    </span>
                  </div>
                </div>
                <span className="mt-6 block w-full rounded-lg bg-gain py-3 text-center font-medium text-white transition-colors group-hover:opacity-90">
                  Browse Models →
                </span>
              </div>
            </Card>
          </Link>
        </div>
      </section>

      {/* Door 3: Provider Directory */}
      <section className="border-t border-line bg-bg">
        <div className="mx-auto max-w-4xl px-4 py-12">
          <div className="text-center mb-8">
              <h2 className="text-2xl font-bold text-content mb-3">Building with your own provider?</h2>
            <p className="text-muted max-w-lg mx-auto">
              Not sure which provider to use? Compare 20+ free LLM APIs and local runners side by side.
            </p>
          </div>
          <Link to="/providers" className="block group">
            <Card className="max-w-2xl mx-auto overflow-hidden hover:scale-[1.02] transition-all duration-200 border-2 border-blue-500/40 bg-surface group-hover:border-blue-500/60">
              <div className="p-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 bg-blue-500/20 rounded-full flex items-center justify-center text-blue-400 text-xl">
                    📊
                  </div>
                  <div>
                    <h3 className="font-semibold text-content">Free LLM Providers & Gateways</h3>
                    <p className="text-sm text-muted">OpenRouter, Together, Groq, Fireworks, OpenAI, Anthropic, Google, Mistral, Cohere, xAI + local runners</p>
                  </div>
                </div>
                <ul className="space-y-2 text-sm text-muted">
                  <li className="flex items-center gap-2"><span className="text-green-500">✓</span> Rate limits, free tier models, features compared</li>
                  <li className="flex items-center gap-2"><span className="text-green-500">✓</span> Gateways, direct providers, local runners categorized</li>
                  <li className="flex items-center gap-2"><span className="text-green-500">✓</span> Signup bonuses, pricing, best-for tags</li>
                  <li className="flex items-center gap-2"><span className="text-green-500">✓</span> Affiliate links help support Hasit AI</li>
                </ul>
                <span className="mt-6 block w-full rounded-lg bg-blue-500 py-3 text-center font-medium text-white transition-colors group-hover:opacity-90">
                  Compare Providers →
                </span>
              </div>
            </Card>
          </Link>
        </div>
      </section>

      {/* Ad slot - Mid content (auto-ads mode) */}
            <section className="border-t border-line bg-surface/30 py-4" aria-label="Advertisement">
              <div className="mx-auto max-w-4xl px-4">
                      <AdSlot format="rectangle" className="mx-auto" />
              </div>
            </section>

            {/* How you earn — no games, real contribution */}
      <section className="border-t border-line bg-bg">
        <div className="mx-auto max-w-4xl px-4 py-16">
          <div className="text-center mb-12">
            <h2 className="text-2xl font-bold text-content mb-3">How you earn credits</h2>
            <p className="text-muted max-w-lg mx-auto">
              Check in, play the arcade, and invite friends. Earn by using and contributing to the product itself.
            </p>
          </div>
          <div className="grid md:grid-cols-3 gap-6">
            <div className="card p-6 text-center">
              <div className="text-accent text-2xl mb-3" aria-hidden="true">🔥</div>
              <h3 className="font-semibold text-content mb-2">Daily check-in</h3>
              <p className="text-muted text-sm leading-relaxed">
                Check in every day: +50,000 credits base, with streak bonuses at 7 and 30 days.
                Sign in with Google to start.
              </p>
            </div>
            <div className="card p-6 text-center">
              <div className="text-gain text-2xl mb-3" aria-hidden="true">🤝</div>
              <h3 className="font-semibold text-content mb-2">Refer a friend</h3>
              <p className="text-muted text-sm leading-relaxed">
                Send your referral link. You both earn milestone rewards as your friend verifies,
                checks in, stays 7 days, and uses 200,000 tokens — up to +500,000 credits each.
              </p>
            </div>
            <div className="card p-6 text-center">
              <div className="text-accent text-2xl mb-3" aria-hidden="true">🎮</div>
              <h3 className="font-semibold text-content mb-2">Play the arcade</h3>
              <p className="text-muted text-sm leading-relaxed">
                Earn credits through skill-based games on the arcade page — up to 61,000 credits a day.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Support Section */}
      <section className="bg-surface/30 border-t border-line">
        <div className="mx-auto max-w-4xl px-4 py-12 text-center">
          <div className="inline-flex items-center gap-2 px-6 py-3 bg-surface-2 rounded-full">
            <span className="text-muted text-sm">
              Need help?
            </span>
            <a
              href="mailto:help@hasit.in"
              className="text-accent font-medium hover:text-accent-hover underline decoration-dotted"
              onClick={(e) => e.stopPropagation()}
            >
              help@hasit.in
            </a>
            <span className="text-muted text-sm">
              • We usually respond within 2 hours
            </span>
          </div>
        </div>
      </section>
    </div>
  )
}
