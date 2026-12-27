export type ChatStorage = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export const LEGACY_FAILED_DRAFT_KEY = 'freellm:chat:failed-draft:v1'

export function chatHistoryKey(userId: string): string {
  return `freellm:chat:history:v1:${userId}`
}

export function failedDraftKey(userId: string): string {
  return `freellm:chat:failed-draft:v1:${userId}`
}

export function clearLegacyFailedDraft(storage: Pick<ChatStorage, 'removeItem'>): void {
  try {
    storage.removeItem(LEGACY_FAILED_DRAFT_KEY)
  } catch {
    // Storage may be disabled.
  }
}

export function loadFailedDraft(
  storage: Pick<ChatStorage, 'getItem' | 'removeItem'>,
  userId: string,
): string {
  // Drop any un-namespaced legacy key so account B can never inherit account A's prompt.
  clearLegacyFailedDraft(storage)
  try {
    return storage.getItem(failedDraftKey(userId)) ?? ''
  } catch {
    return ''
  }
}

export function saveFailedDraft(
  storage: Pick<ChatStorage, 'setItem' | 'removeItem'>,
  userId: string,
  draft: string,
): void {
  try {
    if (!draft) storage.removeItem(failedDraftKey(userId))
    else storage.setItem(failedDraftKey(userId), draft)
  } catch {
    // Storage may be full or disabled.
  }
}

export function clearFailedDraft(
  storage: Pick<ChatStorage, 'removeItem'>,
  userId: string,
): void {
  clearLegacyFailedDraft(storage)
  try {
    storage.removeItem(failedDraftKey(userId))
  } catch {
    // Storage may be disabled.
  }
}

export function loadChatMessages<T>(storage: Pick<ChatStorage, 'getItem'>, userId: string): T[] {
  try {
    const raw = storage.getItem(chatHistoryKey(userId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed as T[] : []
  } catch {
    return []
  }
}

export function saveChatMessages(
  storage: Pick<ChatStorage, 'setItem' | 'removeItem'>,
  userId: string,
  messages: readonly unknown[],
): void {
  try {
    if (messages.length === 0) storage.removeItem(chatHistoryKey(userId))
    else storage.setItem(chatHistoryKey(userId), JSON.stringify(messages))
  } catch {
    // Storage may be full or disabled; the in-memory conversation still works.
  }
}

export function clearChatMessages(storage: Pick<ChatStorage, 'removeItem'>, userId: string): void {
  try {
    storage.removeItem(chatHistoryKey(userId))
  } catch {
    // Storage may be disabled.
  }
}

type RestorableMessage = {
  content?: string
  toolCalls?: unknown[]
  error?: string
  streaming?: boolean
}

/** Drops empty assistant placeholders and clears stale streaming flags on restore. */
export function restoreableChatMessages<T extends RestorableMessage>(messages: readonly T[]): T[] {
  return messages
    .filter((message) =>
      Boolean(message.content) ||
      (Array.isArray(message.toolCalls) && message.toolCalls.length > 0) ||
      Boolean(message.error),
    )
    .map((message) => ({ ...message, streaming: false }))
}
