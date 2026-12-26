// Pure decisions for the mobile chat composer. Kept outside the React
// component so the breakpoint and keyboard behavior can be tested directly.

export const COMPOSER_WIDE_BREAKPOINT = 640
export const COMPOSER_MOBILE_MAX_HEIGHT = 160
export const COMPOSER_DESKTOP_MAX_HEIGHT = 200
export const MOBILE_CHAT_BREAKPOINT = 768

/** Textarea growth cap: smaller on phones so the message list stays visible. */
export function composerMaxHeight(viewportWidth: number): number {
  return viewportWidth >= COMPOSER_WIDE_BREAKPOINT
    ? COMPOSER_DESKTOP_MAX_HEIGHT
    : COMPOSER_MOBILE_MAX_HEIGHT
}

/** Phones use Enter for a newline and send through the explicit button. */
export function isMobileChatViewport(viewportWidth: number): boolean {
  return viewportWidth < MOBILE_CHAT_BREAKPOINT
}

export function shouldSubmitOnEnter(viewportWidth: number, shiftKey: boolean): boolean {
  return !shiftKey && !isMobileChatViewport(viewportWidth)
}

/** Short enough to stay on one line in a 320px-wide composer. */
export function chatComposerPlaceholder(hasVision: boolean): string {
  return hasVision ? 'Message or attach an image…' : 'Message…'
}

export type ChatCostEstimate = {
  estimated_credits: number
  sufficient: boolean
  spendable: number
  max_tokens: number
}

/**
 * Roughly how many credits one short chat exchange consumes (prompt + reply).
 * A deliberately round, documented assumption — not a measurement. Long
 * prompts, attachments and reasoning models cost more.
 */
export const QUESTIONS_TOKENS_ASSUMPTION = 2_500

/** How many typical exchanges a balance buys, floored at zero. */
export function typicalQuestions(credits: number): number {
  if (!Number.isFinite(credits) || credits <= 0) return 0
  return Math.floor(credits / QUESTIONS_TOKENS_ASSUMPTION)
}

/**
 * Credits → a sentence a person can act on. Names the task unit ("questions")
 * and keeps the balance visible, because the number is the thing people check.
 */
export function formatChatCostHint(balance: number, estimate: ChatCostEstimate | null): string {
  const affordable = (credits: number) => `≈ ${typicalQuestions(credits).toLocaleString('en-US')} questions left`
  const shown = `${balance.toLocaleString('en-US')} cr · ${affordable(balance)}`
  if (!estimate) return `Balance ${shown}`
  const reserve = `reserve ≈ ${estimate.estimated_credits.toLocaleString('en-US')} cr · up to ${estimate.max_tokens.toLocaleString('en-US')} output tokens`
  if (!estimate.sufficient) {
    // The reserve—not an expected final charge—must fit before dispatch. Show
    // both numbers so a user can tell why a prompt is blocked.
    return `${reserve} · only ${estimate.spendable.toLocaleString('en-US')} cr spendable · ${affordable(estimate.spendable)}`
  }
  return `${reserve} · ${shown}`
}
