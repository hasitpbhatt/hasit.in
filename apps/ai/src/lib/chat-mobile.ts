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
}

/** Always-visible credit semantics plus the server's worst-case reserve estimate. */
export function formatChatCostHint(balance: number, estimate: ChatCostEstimate | null): string {
  if (!estimate) return `1 cr = 1 token · Balance ${balance.toLocaleString('en-US')} cr`
  if (!estimate.sufficient) {
    return `1 cr = 1 token · Estimated up to ${estimate.estimated_credits.toLocaleString('en-US')} cr · only ${estimate.spendable.toLocaleString('en-US')} spendable`
  }
  return `1 cr = 1 token · Estimated up to ${estimate.estimated_credits.toLocaleString('en-US')} cr · Balance ${balance.toLocaleString('en-US')} cr`
}
