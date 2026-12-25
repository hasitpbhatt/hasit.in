export type ChatStorage = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function chatHistoryKey(userId: string): string {
  return `freellm:chat:history:v1:${userId}`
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
