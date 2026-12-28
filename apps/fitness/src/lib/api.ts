export class ApiError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

type IdempotencyStore = Map<string, Promise<unknown>>

const idempotencyStore: IdempotencyStore = new Map()

function generateIdempotencyKey(): string {
  return `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`
}

function getIdempotencyHeader(key?: string): Record<string, string> {
  const idempotencyKey = key ?? generateIdempotencyKey()
  return { 'Idempotency-Key': idempotencyKey }
}

async function request<T>(
  path: string,
  init?: RequestInit,
  timeoutMs?: number,
  idempotencyKey?: string
): Promise<T> {
  let res: Response
  try {
    const headers: Record<string, string> = {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers as Record<string, string> ?? {}),
      ...getIdempotencyHeader(idempotencyKey),
    }

    res = await fetch(`/api${path}`, {
      credentials: 'same-origin',
      ...init,
      ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
      headers,
    })
  } catch (error) {
    if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new ApiError(504, 'request_timeout', 'This is taking too long. Please try again.')
    }
    throw error
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!res.ok) {
    // Handle 401/403 from Hasit AI - clear token and signal re-auth needed
    if (res.status === 401 || res.status === 403) {
      if (body?.code === 'out_of_credits' || body?.error === 'out_of_credits') {
        throw new ApiError(402, 'out_of_credits', body?.message as string ?? 'Your Hasit AI account is out of credits. Add credits at ai.hasit.in to continue.')
      }
      if (body?.code === 'token_expired' || body?.code === 'reauth_required') {
        throw new ApiError(401, 'reauth_required', body?.message as string ?? 'Your AI token has expired. It will be refreshed automatically.')
      }
    }
    throw new ApiError(
      res.status,
      (body?.error as string) ?? 'unknown',
      (body?.message as string) ?? res.statusText,
    )
  }
  return body as T
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, data?: unknown, timeoutMs?: number, idempotencyKey?: string) =>
    request<T>(path, { method: 'POST', body: data ? JSON.stringify(data) : undefined }, timeoutMs, idempotencyKey),
  put: <T>(path: string, data?: unknown, idempotencyKey?: string) =>
    request<T>(path, { method: 'PUT', body: data ? JSON.stringify(data) : undefined }, undefined, idempotencyKey),
  patch: <T>(path: string, data?: unknown, idempotencyKey?: string) =>
    request<T>(path, { method: 'PATCH', body: data ? JSON.stringify(data) : undefined }, undefined, idempotencyKey),
  del: <T>(path: string, idempotencyKey?: string) =>
    request<T>(path, { method: 'DELETE' }, undefined, idempotencyKey),
}

// Helper to create a tracked mutation with idempotency key
export function createMutation<T>(path: string, data?: unknown, timeoutMs?: number): { promise: Promise<T>; key: string } {
  const key = generateIdempotencyKey()
  const promise = api.post<T>(path, data, timeoutMs, key)
  return { promise, key }
}

// Offline queue types
export type QueuedMutation = {
  id: string
  path: string
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body: unknown
  timestamp: number
  retries: number
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

const mutationQueue: QueuedMutation[] = []
let isProcessingQueue = false
let isOnline = navigator.onLine

// Queue change subscribers for UI indicators
const queueSubscribers = new Set<() => void>()

function notifyQueueChange() {
  queueSubscribers.forEach((cb) => cb())
}

function getDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('fitness-offline', 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('mutations')) {
        db.createObjectStore('mutations', { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function saveQueueToDB(): Promise<void> {
  const db = await getDB()
  const tx = db.transaction('mutations', 'readwrite')
  const store = tx.objectStore('mutations')
  await store.clear()
  for (const mutation of mutationQueue) {
    // resolve/reject are closures and cannot be structured-cloned into
    // IndexedDB (put would throw DataCloneError and lose the whole queue
    // across reloads). Persist only the serializable fields; callbacks are
    // reattached on load.
    store.put({
      id: mutation.id,
      path: mutation.path,
      method: mutation.method,
      body: mutation.body,
      timestamp: mutation.timestamp,
      retries: mutation.retries,
    })
  }
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function loadQueueFromDB(): Promise<void> {
  const db = await getDB()
  const tx = db.transaction('mutations', 'readonly')
  const store = tx.objectStore('mutations')
  const request = store.getAll()
  request.onsuccess = () => {
    for (const stored of request.result as Array<Omit<QueuedMutation, 'resolve' | 'reject'>>) {
      mutationQueue.push({ ...stored, resolve: () => {}, reject: () => {} })
    }
  }
}

async function processQueue(): Promise<void> {
  if (isProcessingQueue || mutationQueue.length === 0 || !isOnline) return
  isProcessingQueue = true

  while (mutationQueue.length > 0 && isOnline) {
    const mutation = mutationQueue[0]
    try {
      const res = await fetch(`/api${mutation.path}`, {
        method: mutation.method,
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': mutation.id,
        },
        body: mutation.body ? JSON.stringify(mutation.body) : undefined,
      })

      if (res.ok) {
        const data = await res.json().catch(() => null)
        mutation.resolve(data)
        mutationQueue.shift()
        await saveQueueToDB()
        notifyQueueChange()
      } else if (res.status === 401 || res.status === 403) {
        // Token expired - clear and retry once
        const body = (await res.json().catch(() => null)) as { code?: string; error?: string; message?: string } | null
        if (body?.code === 'reauth_required' || body?.code === 'token_expired') {
          mutation.retries++
          if (mutation.retries < 2) {
            // Wait a bit and retry
            await new Promise(r => setTimeout(r, 500))
            continue
          }
        }
        mutation.reject(new ApiError(res.status, body?.error ?? 'unauthorized', body?.message ?? 'Unauthorized'))
        mutationQueue.shift()
        await saveQueueToDB()
        notifyQueueChange()
      } else if (res.status === 402) {
        // Out of credits - don't retry, surface to user
        const body = (await res.json().catch(() => null)) as { message?: string } | null
        mutation.reject(new ApiError(402, 'out_of_credits', body?.message ?? 'Out of credits'))
        mutationQueue.shift()
        await saveQueueToDB()
        notifyQueueChange()
      } else if (res.status >= 500 || res.status === 429) {
        // Server error or rate limited - retry with backoff
        mutation.retries++
        if (mutation.retries < 3) {
          await new Promise(r => setTimeout(r, Math.min(1000 * 2 ** mutation.retries, 10000)))
          continue
        }
        const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null
        mutation.reject(new ApiError(res.status, body?.error ?? 'server_error', body?.message ?? 'Server error'))
        mutationQueue.shift()
        await saveQueueToDB()
        notifyQueueChange()
      } else {
        // Client error (4xx) - don't retry
        const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null
        mutation.reject(new ApiError(res.status, body?.error ?? 'client_error', body?.message ?? 'Request failed'))
        mutationQueue.shift()
        await saveQueueToDB()
        notifyQueueChange()
      }
    } catch (err) {
      // Network error - retry
      mutation.retries++
      if (mutation.retries < 3 && isOnline) {
        await new Promise(r => setTimeout(r, Math.min(1000 * 2 ** mutation.retries, 10000)))
        continue
      }
      mutation.reject(err instanceof Error ? err : new Error('Network error'))
      mutationQueue.shift()
      await saveQueueToDB()
    }
  }

  isProcessingQueue = false
}

// Public API for queueing mutations
export function queueMutation(
  path: string,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  body?: unknown
): Promise<unknown> {
  const id = generateIdempotencyKey()
  const mutation: QueuedMutation = {
    id,
    path,
    method,
    body,
    timestamp: Date.now(),
    retries: 0,
    resolve: () => {},
    reject: () => {},
  }

  return new Promise((resolve, reject) => {
    mutation.resolve = resolve
    mutation.reject = reject
    mutationQueue.push(mutation)
    void saveQueueToDB().catch(() => undefined)
    notifyQueueChange()
    if (isOnline) void processQueue()
  })
}

// Initialize offline support
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    isOnline = true
    void processQueue()
  })
  window.addEventListener('offline', () => {
    isOnline = false
  })

  // Load persisted queue on startup
  loadQueueFromDB().then(() => {
    if (mutationQueue.length > 0) {
      notifyQueueChange()
    }
    if (isOnline && mutationQueue.length > 0) {
      void processQueue()
    }
  })
}

// Export for testing/debugging
export function getQueueLength(): number {
  return mutationQueue.length
}

export function isQueueProcessing(): boolean {
  return isProcessingQueue
}

// Subscribe to queue length changes for UI indicators
export function subscribeToQueueChanges(callback: () => void): () => void {
  queueSubscribers.add(callback)
  return () => queueSubscribers.delete(callback)
}
