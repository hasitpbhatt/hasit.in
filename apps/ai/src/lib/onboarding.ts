import { typicalQuestions } from './chat-mobile'

/**
 * Who is at the keyboard. Unknown until a person tells us, so the default is
 * the broadest audience rather than the developer one the app used to assume.
 */
export type Audience = 'everyday' | 'developer' | 'student' | 'professional' | 'enthusiast'

/**
 * Prompts are complete and sendable on purpose: a first-time user should be
 * able to press one and get a real answer, not edit a stub first.
 */
const SUGGESTIONS: Record<Audience, readonly string[]> = {
  everyday: [
    'Explain how compound interest works in plain English',
    'Plan a simple weeknight dinner I can cook in 20 minutes',
    'Rewrite this paragraph so it sounds friendlier',
    'Compare two holiday destinations for a family of four',
  ],
  developer: [
    'Write a Python function that safely parses a date string',
    'Explain what this SQL query does and how to speed it up',
    'Review this function for edge cases and suggest fixes',
    'Turn these requirements into a REST API design',
  ],
  student: [
    'Explain photosynthesis simply, with an analogy',
    'Summarise this chapter in five bullet points',
    'Quiz me on Spanish irregular verbs with ten questions',
    'Walk me through solving a quadratic step by step',
  ],
  professional: [
    'Summarise this contract clause in plain English',
    'Draft a polite follow-up email to a slow vendor',
    'Turn these notes into a short client status report',
    'Check this agreement for anything unusual',
  ],
  enthusiast: [
    'Compare three approaches to long-context retrieval',
    'Write the same function twice so I can compare styles',
    'Explain the trade-offs between two model architectures',
    'Show me how to evaluate an answer for hallucinations',
  ],
}

/** Complete prompts for the chat empty state, filtered to the audience. */
export function taskSuggestions(audience: Audience): readonly string[] {
  return SUGGESTIONS[audience] ?? SUGGESTIONS.everyday
}

/**
 * Best guess at who is about to type, from what we already know. Admins are
 * exploring the product; anyone else is treated as an everyday user rather than
 * assumed technical. Guessing wrong is cheap — these are suggestions, not gates.
 */
export function audienceForUser(user: { role?: string } | null | undefined): Audience {
  return user?.role === 'admin' ? 'developer' : 'everyday'
}

/**
 * The one line a brand-new account reads. States the grant and what it is
 * worth in the unit people actually think in, with no token arithmetic.
 */
export function starterGreeting(starterCredits: number): string {
  const questions = typicalQuestions(starterCredits)
  return `You have ${starterCredits.toLocaleString('en-US')} starter credits — roughly ${questions} questions. Checking in daily earns 50,000 more.`
}
