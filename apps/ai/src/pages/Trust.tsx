import { Helmet } from 'react-helmet-async'
import { Link } from 'react-router-dom'
import { Card } from '../components/ui'
import { TRUST_TOPICS } from '../lib/trust'

export default function Trust() {
  return (
    <>
      <Helmet>
        <title>Trust and data handling — Hasit AI</title>
        <meta
          name="description"
          content="How Hasit AI handles your prompts: chat history stays in your browser, API answers are cached for at most 24 hours for Idempotency-Key retries, no training on your data, encrypted upstream keys, and what to do about account deletion."
        />
      </Helmet>

      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <header className="flex flex-col gap-2">
          <h1 className="text-xl font-semibold sm:text-2xl">Trust and data handling</h1>
          <p className="text-sm leading-relaxed text-muted sm:text-base">
            Plain answers to the questions people ask before pasting anything confidential into an AI tool.
            Where Hasit AI cannot make a stronger promise, this page says so instead of overstating it.
          </p>
        </header>

        <nav aria-label="On this page" className="rounded-xl border border-line bg-surface p-3 sm:p-4">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">On this page</h2>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {TRUST_TOPICS.map((topic) => (
              <li key={topic.id}>
                <a href={`#${topic.id}`} className="inline-flex min-h-[44px] items-center text-accent hover:underline">
                  {topic.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex flex-col gap-4">
          {TRUST_TOPICS.map((topic) => (
            <Card key={topic.id} className="p-4 sm:p-6" >
              <section id={topic.id} aria-labelledby={`${topic.id}-heading`} className="scroll-mt-20">
                <h2 id={`${topic.id}-heading`} className="text-base font-semibold text-content sm:text-lg">
                  {topic.title}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-muted [overflow-wrap:anywhere]">{topic.body}</p>
              </section>
            </Card>
          ))}
        </div>

        <Card className="p-4 sm:p-6">
          <h2 className="text-base font-semibold text-content">Still unsure?</h2>
          <p className="mt-2 text-sm text-muted">
            Ask before you paste. Email{' '}
            <a href="mailto:help@hasit.in" className="inline-flex min-h-[44px] items-center text-accent underline decoration-dotted hover:text-accent-hover">
              help@hasit.in
            </a>{' '}
            with the specific question — provider terms, retention, or a deletion request.
          </p>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <Link to="/chat" className="btn-primary">Open Chat</Link>
            <Link to="/providers" className="btn-secondary">Compare providers</Link>
          </div>
        </Card>
      </div>
    </>
  )
}
