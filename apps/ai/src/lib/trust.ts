/**
 * Trust content lives here so the page and its tests read the same strings.
 *
 * Every statement below is derived from what the code actually does, and is
 * deliberately modest where the system cannot make a stronger promise. Where a
 * capability does not exist (self-service account deletion), the copy says so
 * and points at the human who can do it. Overclaims are worse than gaps.
 */

export type TrustTopic = {
  id: string
  title: string
  body: string
}

export const TRUST_TOPICS: readonly TrustTopic[] = [
  {
    id: 'conversations',
    title: 'Where your conversations are stored',
    body: 'Chat history is kept in your own browser, not on our servers. There is no message table in our database: a conversation lives in your device\'s local storage under your account id, and clearing it on the Chat page deletes it there. Signing out does not silently upload past chats, because they were never uploaded. If you use the API instead of the web chat, your requests are not stored either — only metering totals are kept so billing works.',
  },
  {
    id: 'training',
    title: 'Are prompts used to train models?',
    body: 'We do not train models on your prompts. We have no training pipeline, and we do not sell or share prompt content. Be aware that requests are forwarded to the upstream provider hosting the model you choose, and that provider applies its own data policy. If your prompt must not leave a particular jurisdiction or provider, check that provider\'s terms before pasting sensitive text.',
  },
  {
    id: 'providers',
    title: 'Which providers receive your requests',
    body: 'Each model in the Pool is served by one or more configured upstream providers. When you send a message, the provider that answers is the one your request was routed to — shown on the finished message as "reported by …". Routing can fail over between providers when one refuses or errors, so a retry may reach a different provider for the same model. The Providers page lists which external services are in play and their published terms.',
  },
  {
    id: 'encryption',
    title: 'How keys are encrypted',
    body: 'Upstream provider keys and personal API tokens are encrypted at rest with AES-256-GCM. Browser sessions use a signed token, and your own API keys are shown masked after creation: we store the encrypted value and a short prefix for identification, never enough to reconstruct the key from the list view. If you believe a key has leaked, revoke it on the API page and create a new one.',
  },
  {
    id: 'deletion',
    title: 'Deleting your data',
    body: 'You can delete your chat history yourself at any time with the clear-history control in Chat, and revoke any API key from the API page. We do not currently offer self-service account deletion. To have your account and its ledger records removed, email help@hasit.in from the address on the account and we will do it for you.',
  },
  {
    id: 'retention',
    title: 'What we keep, and for how long',
    body: 'We keep your account record, your credit balance and the ledger of credit movements (needed so balances are auditable), and per-request metering totals. We do not keep the text of your prompts or the model\'s replies. The ledger and metering rows persist for the life of the account because deleting them would make past balances unverifiable.',
  },
  {
    id: 'isolation',
    title: 'Conversations are isolated between accounts',
    body: 'Browser storage is keyed by your user id, so one account on a shared computer cannot read another\'s history through the app. On a shared machine, sign out when you are finished, and clear history if the device is not yours. API requests are authenticated per token and metered to that token\'s owner.',
  },
  {
    id: 'outages',
    title: 'What happens when a provider is unavailable',
    body: 'Pool requests fail over across the provider configurations attached to a model. If every configuration fails, you get an error and no charge for the failed attempt. A model stops accepting traffic entirely when every provider behind it is down, and shows as such on the Models page so you can pick another.',
  },
]

/** One sentence for the landing page. Must stay short enough to read at a glance. */
export function trustSummary(): string {
  return 'Your chats stay in your browser. We store no message content, and we never train on your prompts. Read the full data handling notes.'
}
