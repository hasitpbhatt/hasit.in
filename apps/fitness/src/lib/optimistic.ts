import { api, queueMutation, subscribeToQueueChanges as apiSubscribeToQueueChanges, getQueueLength, type QueuedMutation } from './api'

export type OptimisticUpdate<T> = {
  /** Apply the optimistic update to local state */
  apply: (data: T) => void
  /** Rollback the optimistic update on error */
  rollback: () => void
  /** Optional: commit the server response */
  commit?: (serverData: unknown) => void
}

/**
 * Execute a mutation with optimistic UI update.
 * - Immediately applies the optimistic update
 * - Sends the request (with idempotency key)
 * - On success: calls commit (if provided)
 * - On error: rolls back and re-throws
 */
export async function mutateOptimistically<TRequest, TResponse>(
  path: string,
  requestData: TRequest,
  optimisticUpdate: OptimisticUpdate<TRequest>,
  options?: { method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE'; timeoutMs?: number; queueIfOffline?: boolean }
): Promise<TResponse> {
  const { method = 'POST', timeoutMs, queueIfOffline = true } = options ?? {}

  // Apply optimistic update immediately
  optimisticUpdate.apply(requestData)

  try {
    let response: TResponse
    if (method === 'POST') {
      response = await api.post<TResponse>(path, requestData, timeoutMs)
    } else if (method === 'PUT') {
      response = await api.put<TResponse>(path, requestData)
    } else if (method === 'PATCH') {
      response = await api.patch<TResponse>(path, requestData)
    } else if (method === 'DELETE') {
      response = await api.del<TResponse>(path)
    } else {
      throw new Error(`Unsupported method: ${method}`)
    }

    // Commit server response if handler provided
    if (optimisticUpdate.commit) {
      optimisticUpdate.commit(response)
    }

    return response
  } catch (err) {
    // Rollback on error
    optimisticUpdate.rollback()
    throw err
  }
}

/**
 * Queue a mutation for offline execution.
 * Returns a promise that resolves when the mutation completes (now or later).
 */
export function queueOptimisticMutation<TRequest>(
  path: string,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  data?: TRequest
): Promise<unknown> {
  return queueMutation(path, method, data)
}

/**
 * Hook for managing optimistic state with rollback support
 */
export function createOptimisticState<T>(initialValue: T) {
  let currentValue = initialValue
  let previousValue: T | null = null
  const subscribers = new Set<(value: T) => void>()

  return {
    get value() {
      return currentValue
    },
    get(): T {
      return currentValue
    },
    set(value: T) {
      currentValue = value
      subscribers.forEach((cb) => cb(value))
    },
    update(fn: (value: T) => T) {
      currentValue = fn(currentValue)
      subscribers.forEach((cb) => cb(currentValue))
    },
    // Start an optimistic transaction
    begin() {
      previousValue = currentValue
    },
    // Commit the transaction (discard previous)
    commit() {
      previousValue = null
    },
    // Rollback to previous value
    rollback() {
      if (previousValue !== null) {
        currentValue = previousValue
        previousValue = null
        subscribers.forEach((cb) => cb(currentValue))
      }
    },
    subscribe(cb: (value: T) => void) {
      subscribers.add(cb)
      return () => subscribers.delete(cb)
    },
  }
}

/**
 * React hook for optimistic mutations with local state
 */
export function useOptimisticMutation<TState, TRequest, TResponse>(
  state: TState,
  setState: React.Dispatch<React.SetStateAction<TState>>,
  applyOptimistic: (state: TState, request: TRequest) => TState,
  rollbackOptimistic: (state: TState, request: TRequest) => TState,
  commitOptimistic?: (state: TState, response: TResponse) => TState
) {
  const execute = async (
    path: string,
    request: TRequest,
    options?: { method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE'; timeoutMs?: number }
  ): Promise<TResponse> => {
    // Apply optimistic update
    setState((prev) => applyOptimistic(prev, request))

    try {
      let response: TResponse
      const { method = 'POST', timeoutMs } = options ?? {}

      if (method === 'POST') {
        response = await api.post<TResponse>(path, request, timeoutMs)
      } else if (method === 'PUT') {
        response = await api.put<TResponse>(path, request)
      } else if (method === 'PATCH') {
        response = await api.patch<TResponse>(path, request)
      } else if (method === 'DELETE') {
        response = await api.del<TResponse>(path)
      } else {
        throw new Error(`Unsupported method: ${method}`)
      }

      // Commit with server response
      if (commitOptimistic) {
        setState((prev) => commitOptimistic(prev, response))
      }

      return response
    } catch (err) {
      // Rollback on error
      setState((prev) => rollbackOptimistic(prev, request))
      throw err
    }
  }

  return { execute }
}

/**
 * Get the current offline queue length for UI indicators
 */
export function getOfflineQueueLength(): number {
  return getQueueLength()
}

/**
 * Subscribe to offline queue changes
 */
export function subscribeToQueueChanges(cb: (length: number) => void): () => void {
  return apiSubscribeToQueueChanges(() => cb(getOfflineQueueLength()))
}
