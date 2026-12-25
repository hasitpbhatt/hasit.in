/**
 * Landing copy as data, so the proposition can be tested and changed without
 * touching markup. One proposition, one primary action, four concrete doors.
 */

export const HERO = {
  eyebrow: 'Hasit AI',
  headline: 'Find the right AI model, and know what it costs.',
  subhead:
    'One balance across many models. Compare them side by side, see the cost of a message before you send it, and call the same models from your own code.',
  primaryCta: { label: 'Start a chat', href: '/chat' },
  secondaryCta: { label: 'Explore models', href: '/models' },
} as const

export type Pillar = {
  title: string
  body: string
  to: string
  cta: string
}

export const PRODUCT_PILLARS: readonly Pillar[] = [
  {
    title: 'Chat across models',
    body: 'Talk to any model in the Pool from your browser. Your balance covers all of them, and failover is built in.',
    to: '/chat',
    cta: 'Open chat',
  },
  {
    title: 'Compare and choose',
    body: 'See capabilities, context window, latency and price together, then pick the model that fits the task.',
    to: '/models',
    cta: 'Browse models',
  },
  {
    title: 'Build with the API',
    body: 'The same Pool behind an OpenAI-compatible endpoint. Point your existing client at it and go.',
    to: '/developers',
    cta: 'Read the API docs',
  },
  {
    title: 'Compare providers',
    body: 'Weigh external providers and gateways on free tiers, rate limits and features — including local runners.',
    to: '/providers',
    cta: 'Compare providers',
  },
]

/** A real, copyable request. Endpoint and scheme match the gateway. */
export function developerSnippet(): string {
  return [
    'curl https://ai.hasit.in/v1/chat/completions \\',
    '  -H "Authorization: Bearer $HASIT_API_KEY" \\',
    '  -H "Content-Type: application/json" \\',
    '  -d \'{"model": "<model-slug>", "messages": [{"role":"user","content":"Hello"}]}\'',
  ].join('\n')
}
