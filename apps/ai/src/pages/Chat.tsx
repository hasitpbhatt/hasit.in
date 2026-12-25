import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import {
  MAX_WIRE_IMAGES,
  streamChat,
  toolRequestPayload,
  toWireHistory,
  toWireMessages,
  type ChatSseEvent,
  type ToolCall,
} from '../lib/chat'
import { getClientToolDefinitions, runClientToolCalls } from '../lib/tools'
import { chatComposerPlaceholder, composerMaxHeight, formatChatCostHint, shouldSubmitOnEnter, type ChatCostEstimate } from '../lib/chat-mobile'
import { hasStarterCredits, STARTER_CREDITS } from '../lib/starter'
import { loginHref } from '../lib/login-redirect'
import {
  clearChatMessages,
  loadChatMessages,
  restoreableChatMessages,
  saveChatMessages,
} from '../lib/chat-history'
import { api, normalizeCatalogModel, type CatalogModel } from '../lib/api'
import { fileToImageDataUrl } from '../lib/image'
import { useAuth } from '../lib/useAuth'
import { Button, Card, Credits, Select, AdSlot, useConfirm } from '../components/ui'
import ChatMessageContent from '../components/ChatMessageContent'

type Model = CatalogModel

type ToolCallView = {
  id: string
  name: string
  arguments: string
  status: 'running' | 'done' | 'error'
  output?: string
}

type Message = {
  id: string
  role: 'user' | 'assistant' | 'tool'
  content: string
  images?: string[]
  streaming?: boolean
  error?: string
  model?: string | null
  toolCalls?: ToolCallView[]
  toolCallId?: string
  toolName?: string
  cost?: {
    credits: number | null
    input: number | null
    output: number | null
    total: number | null
    source: string
    status: string
    model: string | null
    provider?: string | null
    latencyMs: number | null
    firstTokenMs: number | null
    tokensPerSec: number | null
  }
}

/** Hard cap on model calls in one user turn so a tool loop can never run away. */
const MAX_TOOL_ROUNDS = 5

// One human-readable note for a finished message's footer: how the Pool call
// was billed — provider-reported usage, the flat rate when usage never
// arrived, or the flat rate charged for a stream the caller stopped early.
function billingNote(cost: NonNullable<Message['cost']>): string {
  if (cost.status === 'unknown') return ' · billing did not finish — check Usage'
  if (cost.status === 'aborted') return ' · flat rate — stream stopped'
  if (cost.source === 'reported') return ` · reported by ${cost.provider ?? cost.model ?? 'provider'}`
  if (cost.source === 'flat_rate') return ' · flat rate — usage unreported'
  return ''
}

const statusDot: Record<string, string> = {
  live: 'bg-gain',
  slow: 'bg-warn',
  down: 'bg-loss',
  unknown: 'bg-muted',
}

const CHAT_STORAGE_KEY = 'freellm:chat:v1'
const MAX_ATTACHMENTS = 4

type ChatPersisted = { selectedModel?: string; toolsEnabled?: boolean }
const FAILED_DRAFT_KEY = 'freellm:chat:failed-draft:v1'

function loadChatPersisted(): ChatPersisted {
  try {
    // Legacy records carried mode='byok' + selectedKeyId. Pool is the only mode.
    const raw = JSON.parse(localStorage.getItem(CHAT_STORAGE_KEY) ?? '{}') as Record<string, unknown>
    return {
      ...(typeof raw.selectedModel === 'string' ? { selectedModel: raw.selectedModel } : {}),
      ...(typeof raw.toolsEnabled === 'boolean' ? { toolsEnabled: raw.toolsEnabled } : {}),
    }
  } catch {
    return {}
  }
}

function saveChatPersisted(state: ChatPersisted) {
  localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(state))
}

function requestClock(): number {
  return Date.now()
}

export default function Chat() {
  const { user, accessToken, loading: authLoading, refresh } = useAuth()
  const { confirm, ConfirmModal } = useConfirm()
  const userId = user?.id ?? null
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const [models, setModels] = useState<Model[]>([])
  const [catalogState, setCatalogState] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading')
  const [selected, setSelected] = useState<string>(() => loadChatPersisted().selectedModel ?? '')
  const [toolsEnabled, setToolsEnabled] = useState<boolean>(() => loadChatPersisted().toolsEnabled ?? false)
  const [messages, setMessages] = useState<Message[]>([])
  const [hydratedKey, setHydratedKey] = useState<string | null>(null)
  const messagesRef = useRef<Message[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [liveStatus, setLiveStatus] = useState('')
  const [banner, setBanner] = useState<{
    kind: 'warn' | 'err'
    text: string
    action?: { label: string; to?: string; onClick?: () => void }
  } | null>(null)
  const [attachments, setAttachments] = useState<string[]>([])
  const [attaching, setAttaching] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const attachingRef = useRef(false)
  const visionRef = useRef(false)
  const lastInputRef = useRef('')
  const [retryAvailable, setRetryAvailable] = useState(false)
  const [failedDraft, setFailedDraft] = useState('')
  const [failedTurnIds, setFailedTurnIds] = useState<string[]>([])
  const [costEstimate, setCostEstimate] = useState<ChatCostEstimate | null>(null)
  const estimateSeqRef = useRef(0)
  const [modelDetailsOpen, setModelDetailsOpen] = useState(false)
  const [lowBalanceDismissed, setLowBalanceDismissed] = useState(false)
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const pendingRef = useRef('')
  const rafRef = useRef<number | null>(null)
  const stickRef = useRef(true)
  const [pinned, setPinned] = useState(true)

  const loadModels = useCallback(async () => {
    setCatalogState('loading')
    try {
      const data = await api.get<{ models: unknown }>('/models')
      const catalog = Array.isArray(data?.models) ? data.models.map(normalizeCatalogModel) : []
      setModels(catalog)
      setCatalogState(catalog.length > 0 ? 'ready' : 'empty')
      const wanted = searchParams.get('model')
      const saved = loadChatPersisted().selectedModel
      if (wanted && catalog.some((m) => m.slug === wanted)) setSelected(wanted)
      else if (saved && catalog.some((m) => m.slug === saved)) setSelected(saved)
      else if (catalog.length > 0) setSelected((prev) => prev || catalog[0].slug)
    } catch {
      setCatalogState('error')
      setBanner({
        kind: 'err',
        text: 'Could not load the model catalog.',
        action: { label: 'Retry', onClick: () => void loadModels() },
      })
    }
  }, [searchParams])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- catalog load on mount/user change
    void loadModels()
  }, [loadModels])

  useEffect(() => {
    if (!searchParams.has('mode') && !searchParams.has('key')) return
    // oxlint-disable-next-line react/set-state-in-effect -- strip stale BYOK params from old links
    const next = new URLSearchParams(searchParams)
    next.delete('mode')
    next.delete('key')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- migrate legacy persisted BYOK state to pool
    try {
      const raw = localStorage.getItem(CHAT_STORAGE_KEY) ?? ''
      if (raw.includes('"mode"') || raw.includes('selectedKeyId')) saveChatPersisted(loadChatPersisted())
    } catch {
      // storage unavailable — nothing to migrate
    }
  }, [])

  useEffect(() => {
    saveChatPersisted({ ...loadChatPersisted(), selectedModel: selected, toolsEnabled })
  }, [selected, toolsEnabled])

  useEffect(() => {
    try {
      setFailedDraft(localStorage.getItem(FAILED_DRAFT_KEY) ?? '')
    } catch {
      // The editable composer remains available if storage is blocked.
    }
  }, [])

  useEffect(() => {
    if (!userId) {
      setMessages([])
      setHydratedKey(null)
      return
    }
    // Restore the signed-in user's active conversation without leaking it to
    // another account on the same browser.
    setMessages(restoreableChatMessages(loadChatMessages<Message>(localStorage, userId)))
    setHydratedKey(userId)
  }, [userId])

  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  useEffect(() => {
    if (!userId || hydratedKey !== userId || busy) return
    saveChatMessages(localStorage, userId, messages)
  }, [messages, busy, userId, hydratedKey])

  useEffect(() => {
    if (!userId) return
    return () => {
      if (messagesRef.current.length > 0) {
        saveChatMessages(localStorage, userId, messagesRef.current)
      }
    }
  }, [userId])

  const resizeComposer = useCallback(() => {
    const el = inputRef.current
    if (!el || typeof window === 'undefined') return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, composerMaxHeight(window.innerWidth))}px`
  }, [])

  useEffect(() => {
    resizeComposer()
  }, [input, resizeComposer])

  const messageCount = messages.length
  useEffect(() => {
    const el = scrollRef.current
    if (el && stickRef.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [messageCount, stickRef])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      abortRef.current = null
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
      pendingRef.current = ''
    }
  }, [])

  const model = models.find((m) => m.slug === selected) ?? null
  const modelHasVision = !!model?.capabilities.includes('vision')
  const modelHasTools = !!model?.capabilities.includes('tools')

  useEffect(() => {
    visionRef.current = modelHasVision
    // oxlint-disable-next-line react/set-state-in-effect -- leaving a vision model drops pending images
    if (!modelHasVision) setAttachments([])
  }, [modelHasVision])

  useEffect(() => {
    const prompt = input.trim()
    if (!model || busy || (!prompt && !(modelHasVision && attachments.length > 0))) {
      setCostEstimate(null)
      return
    }
    const sequence = ++estimateSeqRef.current
    const timer = setTimeout(() => {
      const draft: Message = {
        id: 'estimate-draft',
        role: 'user',
        content: prompt,
        ...(attachments.length > 0 ? { images: attachments } : {}),
      }
      const estimateHistory = [...messages, draft]
      const wire = toWireMessages(toWireHistory(estimateHistory))
      const definitions = modelHasTools ? getClientToolDefinitions() : []
      api.post<ChatCostEstimate>('/chat/estimate', {
        model: selected,
        messages: wire.messages,
        ...toolRequestPayload(definitions, toolsEnabled, estimateHistory),
      })
        .then((data) => {
          if (sequence === estimateSeqRef.current) setCostEstimate(data)
        })
        .catch(() => {
          if (sequence === estimateSeqRef.current) setCostEstimate(null)
        })
    }, 300)
    return () => clearTimeout(timer)
  }, [input, attachments, messages, model, modelHasVision, modelHasTools, selected, toolsEnabled, busy])

  /** Appends buffered stream text in one paint, then follows only if pinned. */
  function flushPending(assistantId: string) {
    rafRef.current = null
    const text = pendingRef.current
    if (!text) return
    pendingRef.current = ''
    setMessages((prev) =>
      prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + text } : m)),
    )
    if (stickRef.current) {
      requestAnimationFrame(() => {
        const el = scrollRef.current
        if (el && stickRef.current) el.scrollTop = el.scrollHeight
      })
    }
  }

  function scheduleFlush(assistantId: string) {
    if (rafRef.current !== null) return
    rafRef.current = requestAnimationFrame(() => flushPending(assistantId))
  }

  function handleScroll() {
    const el = scrollRef.current
    if (!el) return
    const pinnedNow = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    stickRef.current = pinnedNow
    setPinned(pinnedNow)
  }

  async function attachImages(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length === 0 || busy || !modelHasVision || attachingRef.current) return
    const room = MAX_ATTACHMENTS - attachments.length
    if (room <= 0) {
      setBanner({ kind: 'warn', text: `You can attach up to ${MAX_ATTACHMENTS} images per message.` })
      return
    }
    attachingRef.current = true
    setAttaching(true)
    setBanner(null)
    try {
      const converted: string[] = []
      for (const file of files.slice(0, room)) {
        // The model can change while a large image is decoding. Never let a
        // conversion repopulate attachments after switching to a text model.
        if (!visionRef.current) return
        converted.push(await fileToImageDataUrl(file))
      }
      if (!visionRef.current) return
      setAttachments((previous) => [...previous, ...converted].slice(0, MAX_ATTACHMENTS))
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Could not read that image.' })
    } finally {
      attachingRef.current = false
      setAttaching(false)
    }
  }

  function removeAttachment(index: number) {
    setAttachments((previous) => previous.filter((_, i) => i !== index))
  }

  async function send(event?: FormEvent, overrideContent?: string) {
    event?.preventDefault()
    const content = (overrideContent ?? input).trim()
    const images = overrideContent === undefined ? attachments : []
    if ((!content && images.length === 0) || busy) return
    if (!model) {
      setBanner({ kind: 'err', text: 'Choose a model before sending. Your draft is still in the composer.' })
      return
    }
    if (modelLocked) {
      setBanner({ kind: 'warn', text: `${model.label} requires ${model.access_tier} tier — upgrade not available yet. Your draft is still in the composer.` })
      return
    }
    if (model.status === 'down') {
      setBanner({ kind: 'warn', text: `${model.label} is down right now — pick another model. Your draft is still in the composer.` })
      return
    }
    const hadImages = images.length > 0
    const previousFailedDraft = failedDraft
    lastInputRef.current = content
    setRetryAvailable(false)
    setFailedTurnIds([])
    if (content) {
      setFailedDraft(content)
      try { localStorage.setItem(FAILED_DRAFT_KEY, content) } catch { /* best effort */ }
    }

    abortRef.current?.abort()
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    pendingRef.current = ''

    const requestId = crypto.randomUUID()
    const userMessage: Message = {
      id: `u-${requestId}`,
      role: 'user',
      content,
      ...(images.length > 0 ? { images } : {}),
    }
    const requestModelSlug = model.slug
    const requestModelLabel = model.label
    const requestFlatRate = model.flat_rate_credits ?? 0
    const allToolDefinitions = modelHasTools ? getClientToolDefinitions() : []
    const toolDefinitions = toolsEnabled ? allToolDefinitions : []

    let history: Message[] = [...messages, userMessage]
    setMessages(history)
    setInput('')
    setAttachments([])
    setBusy(true)
    setBanner(null)

    const controller = new AbortController()
    abortRef.current = controller

    try {
      let anySettled = false
      const turnMessageIds: string[] = [userMessage.id]
      setLiveStatus('Assistant is responding.')
      for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
        if (controller.signal.aborted) break

        const callId = crypto.randomUUID()
        const assistantId = `a-${callId}`
        turnMessageIds.push(assistantId)
        const startedAt = requestClock()
        let firstTokenMs: number | null = null
        let latestUsage: { input: number | null; output: number | null; total: number | null; source: string } | null = null
        let streamedContent = ''
        let requestedToolCalls: ToolCall[] = []
        let settledCost: Message['cost'] | undefined

        setMessages([
          ...history,
          { id: assistantId, role: 'assistant', content: '', streaming: true, model: requestModelLabel },
        ])

        const wire = toWireMessages(toWireHistory(history))
        if (wire.omittedImages > 0) {
          setBanner({
            kind: 'warn',
            text: `${wire.omittedImages} older image${wire.omittedImages === 1 ? '' : 's'} not sent — the request allows at most ${MAX_WIRE_IMAGES} images. Text history was still sent.`,
          })
        }

        const payload = {
          model: requestModelSlug,
          request_id: callId,
          messages: wire.messages,
          ...toolRequestPayload(allToolDefinitions, toolsEnabled, history),
        }

        const result = await streamChat(
          payload,
          accessToken ?? '',
          {
            onDelta: (chunk) => {
              if (firstTokenMs === null) firstTokenMs = requestClock() - startedAt
              streamedContent += chunk
              pendingRef.current += chunk
              scheduleFlush(assistantId)
            },
            onToolCalls: (calls) => {
              requestedToolCalls = calls
            },
            onUsage: (usage) => {
              latestUsage = usage
              flushPending(assistantId)
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        cost: {
                          credits: m.cost?.credits ?? null,
                          input: usage.input,
                          output: usage.output,
                          total: usage.total,
                          source: usage.source,
                          status: 'streaming',
                          model: requestModelLabel,
                          latencyMs: null,
                          firstTokenMs,
                          tokensPerSec: null,
                        },
                      }
                    : m,
                ),
              )
            },
            onSettled: (settled: Extract<ChatSseEvent, { type: 'settled' }>) => {
              anySettled = true
              flushPending(assistantId)
              const latencyMs = requestClock() - startedAt
              const output = latestUsage?.output ?? null
              const tokensPerSec =
                typeof output === 'number' && output > 0 && latencyMs > 0 ? output / (latencyMs / 1000) : null
              const cost = {
                credits: settled.credits_charged,
                input: latestUsage?.input ?? null,
                output: latestUsage?.output ?? null,
                total: latestUsage?.total ?? null,
                source: latestUsage?.source ?? 'flat_rate',
                status: settled.status,
                model: requestModelLabel,
                provider: settled.provider ?? null,
                latencyMs,
                firstTokenMs,
                tokensPerSec,
              }
              settledCost = cost
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        streaming: false,
                        cost: {
                          ...cost,
                          input: latestUsage?.input ?? m.cost?.input ?? null,
                          output: latestUsage?.output ?? m.cost?.output ?? null,
                          total: latestUsage?.total ?? m.cost?.total ?? null,
                          source: latestUsage?.source ?? m.cost?.source ?? 'flat_rate',
                        },
                      }
                    : m,
                ),
              )
            },
          },
          controller.signal,
        )

        flushPending(assistantId)

        if (!result.completed) {
          setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, streaming: false } : m)))
          if (result.error && result.error !== 'aborted') {
            if (!content && previousFailedDraft && round === 0) {
              setFailedDraft(previousFailedDraft)
              try { localStorage.setItem(FAILED_DRAFT_KEY, previousFailedDraft) } catch { /* best effort */ }
            }
            const failedAssistantId = assistantId
            setMessages((prev) =>
              prev.map((m) =>
                m.id === failedAssistantId && m.content === ''
                  ? { ...m, streaming: false, error: result.error }
                  : { ...m, streaming: false },
              ),
            )
            setFailedTurnIds(turnMessageIds)
            setLiveStatus(`Chat failed: ${result.error ?? 'unknown error'}`)
            if (result.status === 402) {
              setBanner({
                kind: 'err',
                text: result.shortfall != null
                  ? `Not enough credits — short by about ${result.shortfall.toLocaleString('en-US')} cr.`
                  : result.error ?? 'Chat failed.',
                action: { label: 'Earn more', to: '/earn' },
              })
            } else if (result.status === 401) {
              const chargeNotice = anySettled
                ? 'This step failed and was not charged; earlier tool steps were billed separately.'
                : 'Nothing was charged.'
              setBanner({
                kind: 'err',
                text: `Session expired — sign in again to continue. ${chargeNotice}`,
                action: {
                  label: 'Sign in again',
                  to: loginHref(location.pathname, location.search, location.hash),
                },
              })
              setRetryAvailable(!hadImages && round === 0)
            } else if (result.status === 403) {
              setBanner({ kind: 'err', text: result.error ?? 'Chat failed.' })
            } else {
              const chargeNotice = anySettled
                ? 'This step failed and was not charged; earlier tool steps were billed separately.'
                : 'Nothing was charged.'
              setBanner({ kind: 'err', text: `${result.error ?? 'Chat failed.'} ${chargeNotice}` })
              setRetryAvailable(!hadImages && round === 0)
            }
          } else if (result.error === 'aborted') {
            setBanner({
              kind: 'warn',
              text: `Stream stopped — charges may apply at the flat rate (${requestFlatRate.toLocaleString('en-US')} cr base). Balance will update shortly.`,
            })
            setLiveStatus('Response stopped.')
            await refresh()
          } else {
            // stream completed without settled (e.g., no usage block) — still stop streaming UI
            setRetryAvailable(false)
          }
          return
        }

        if (content) {
          try {
            if (localStorage.getItem(FAILED_DRAFT_KEY) === content) {
              setFailedDraft('')
              localStorage.removeItem(FAILED_DRAFT_KEY)
            }
          } catch { /* best effort */ }
        }
        setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, streaming: false } : m)))
        await refresh()

        if (requestedToolCalls.length === 0) {
          setRetryAvailable(false)
          setFailedTurnIds([])
          setLiveStatus('Assistant finished.')
          return
        }

        setLiveStatus(`Using ${requestedToolCalls.length} browser tool${requestedToolCalls.length === 1 ? '' : 's'}.`)

        const toolsCanRun = toolsEnabled && toolDefinitions.length > 0
        const initialViews: ToolCallView[] = requestedToolCalls.map((call) => ({
          id: call.id,
          name: call.function.name,
          arguments: call.function.arguments,
          status: toolsCanRun ? 'running' : 'error',
          ...(toolsCanRun ? {} : { output: JSON.stringify({ error: 'Tools are turned off for this model.' }) }),
        }))
        setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, toolCalls: initialViews } : m)))

        if (!toolsCanRun) {
          setBanner({ kind: 'err', text: 'The model asked to run a tool, but tools are turned off for this model.' })
          setLiveStatus('The model asked to run a tool, but browser tools are turned off.')
          return
        }

        const completedViews: ToolCallView[] = []
        const toolMessages: Message[] = []
        await runClientToolCalls(requestedToolCalls, {
          shouldStop: () => controller.signal.aborted,
          onResult: (result) => {
            const view: ToolCallView = {
              id: result.id,
              name: result.name,
              arguments: result.arguments,
              status: result.status,
              output: result.output,
            }
            completedViews.push(view)
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, toolCalls: m.toolCalls?.map((existing) => (existing.id === result.id ? view : existing)) }
                  : m,
              ),
            )
            toolMessages.push({
              id: `t-${result.id}`,
              role: 'tool',
              content: result.output,
              toolCallId: result.id,
              toolName: result.name,
            })
          },
        })

        if (controller.signal.aborted) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId && m.toolCalls
                ? {
                    ...m,
                    toolCalls: m.toolCalls.map((call) =>
                      call.status === 'running'
                        ? { ...call, status: 'error', output: JSON.stringify({ error: 'Stopped.' }) }
                        : call,
                    ),
                  }
                : m,
            ),
          )
          setBanner({
            kind: 'warn',
            text: 'Stream stopped during tool execution. Remaining tools were cancelled; any completed rounds may be billed.',
          })
          setLiveStatus('Stopped during tool execution.')
          await refresh()
          return
        }

        history = [
          ...history,
          {
            id: assistantId,
            role: 'assistant',
            content: streamedContent,
            model: requestModelLabel,
            toolCalls: completedViews,
            ...(settledCost ? { cost: settledCost } : {}),
          },
          ...toolMessages,
        ]

        if (round === MAX_TOOL_ROUNDS - 1) {
          setBanner({
            kind: 'warn',
            text: `Stopped after ${MAX_TOOL_ROUNDS} tool rounds. Send a message to continue.`,
          })
          setLiveStatus(`Stopped after ${MAX_TOOL_ROUNDS} tool rounds.`)
          return
        }
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setBusy(false)
      }
    }
  }

  function stop() {
    abortRef.current?.abort()
    setBusy(false)
  }

  function restoreFailedDraft() {
    if (!failedDraft) return
    if (input.trim() && input !== failedDraft) {
      setBanner({ kind: 'warn', text: 'The composer already has text. Clear it before restoring the failed prompt.' })
      return
    }
    setInput(failedDraft)
    setFailedDraft('')
    setAttachments([])
    setRetryAvailable(false)
    setBanner(null)
    if (failedTurnIds.length > 0) {
      const ids = new Set(failedTurnIds)
      setMessages((prev) => prev.filter((message) => !ids.has(message.id)))
      setFailedTurnIds([])
    }
    try { localStorage.removeItem(FAILED_DRAFT_KEY) } catch { /* best effort */ }
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  function resetChat() {
    abortRef.current?.abort()
    abortRef.current = null
    setBusy(false)
    setMessages([])
    setInput('')
    setAttachments([])
    setBanner(null)
    setRetryAvailable(false)
    setFailedDraft('')
    setFailedTurnIds([])
    setPinned(true)
    stickRef.current = true
    setLiveStatus('New chat started.')
    if (userId) clearChatMessages(localStorage, userId)
    try { localStorage.removeItem(FAILED_DRAFT_KEY) } catch { /* best effort */ }
  }

  function startNewChat() {
    if (messages.length > 0 && typeof window !== 'undefined') {
      confirm({
        title: 'Start a new chat',
        message: 'Start a new chat? This clears the current conversation.',
        variant: 'primary',
        confirmText: 'Start new chat',
        onConfirm: resetChat,
      })
      return
    }
    resetChat()
  }

  function chooseSuggestion(prompt: string) {
    setInput(prompt)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  function copyAnswer(message: Message) {
    if (!message.content || !navigator.clipboard) return
    void navigator.clipboard.writeText(message.content)
      .then(() => {
        setCopiedMessageId(message.id)
        setTimeout(() => setCopiedMessageId((current) => (current === message.id ? null : current)), 1500)
      })
      .catch(() => {})
  }

  function editPromptFrom(assistantId: string) {
    const assistantIndex = messages.findIndex((message) => message.id === assistantId)
    if (assistantIndex < 0) return
    let userIndex = assistantIndex
    while (userIndex >= 0 && messages[userIndex].role !== 'user') userIndex -= 1
    if (userIndex < 0) return
    const prompt = messages[userIndex].content
    setMessages((prev) => prev.slice(0, userIndex))
    setInput(prompt)
    setFailedDraft('')
    setRetryAvailable(false)
    setBanner(null)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  useEffect(() => {
    if (!busy) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') stop()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy])

  if (authLoading) {
    return <p className="px-4 py-12 text-center text-sm text-muted md:px-0">Loading…</p>
  }
  if (!user) {
    return (
      <div className="px-4 py-6 md:p-0">
        <Card className="mx-auto max-w-md p-8 text-center">
          <h1 className="text-lg font-semibold">Chat</h1>
          <p className="mt-2 text-sm text-muted">
            Sign in to chat with The Pool. Credits spend 1:1 on tokens — earn them on the{' '}
            <Link to="/earn" className="text-accent hover:underline">earn page</Link>.
          </p>
          <div className="mt-4 flex justify-center gap-3">
            <Link to={loginHref('/chat')} className="btn-primary">Sign in with Google</Link>
          </div>
        </Card>
      </div>
    )
  }

  const TIER_RANK: Record<string, number> = { free: 0, pro: 1, enterprise: 2 }
  const userTierRank = TIER_RANK[user.tier ?? 'free'] ?? 0
  const modelTierRank = (tier: string | undefined) => TIER_RANK[tier ?? 'free'] ?? 0
  const modelLocked = !!model && model.access_tier !== 'free' && user.role !== 'admin' && userTierRank < modelTierRank(model.access_tier)

  const isStarterAccount = hasStarterCredits(user, requestClock())
  const hasPrompt = !!input.trim() || (modelHasVision && attachments.length > 0)
  const canSend = !!model && !modelLocked && model.status !== 'down' && hasPrompt
  const sendBlockReason = catalogState === 'error'
    ? 'Could not load the model catalog. Use Retry above.'
    : catalogState === 'empty'
      ? 'No models are available right now.'
      : catalogState === 'loading' || !model
        ? 'Waiting for the model catalog to load.'
        : modelLocked
          ? `${model.label} needs ${model.access_tier} tier — ask an admin to upgrade, or pick a free model.`
          : model.status === 'down'
            ? `${model.label} is down right now — pick another model; failed requests are never charged.`
            : !hasPrompt
              ? 'Type a message or attach an image.'
              : ''
  const showSendBlockReason =
    !canSend && Boolean(sendBlockReason) &&
    (catalogState !== 'ready' || modelLocked || model?.status === 'down' || hasPrompt)

  // Build dropdown options
  const poolOptions = models.map((m) => {
    const locked = m.access_tier !== 'free' && user.role !== 'admin' && userTierRank < modelTierRank(m.access_tier)
    const badges = [
      m.status === 'down' ? 'unavailable' : '',
      m.capabilities.includes('vision') ? 'vision' : '',
      m.capabilities.includes('tools') ? 'tools' : '',
      m.access_tier !== 'free' ? `${m.access_tier}${locked ? ' · locked' : ''}` : '',
    ].filter(Boolean)
    return {
      value: m.slug,
      // Native <option> elements cannot render JSX reliably on mobile browsers.
      label: badges.length > 0 ? `${m.label} — ${badges.join(' · ')}` : m.label,
      disabled: locked,
    }
  })

  const turnTotals = new Map<string, { credits: number; calls: number }>()
  {
    let runningCredits = 0
    let runningCalls = 0
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index]
      if (message.role === 'user') {
        runningCredits = 0
        runningCalls = 0
        continue
      }
      if (message.role !== 'assistant') continue
      runningCalls += 1
      if (message.cost?.credits != null) runningCredits += message.cost.credits
      const next = messages[index + 1]
      if (runningCalls > 1 && (!next || next.role === 'user')) {
        turnTotals.set(message.id, { credits: runningCredits, calls: runningCalls })
      }
    }
  }

  const messageScrollToLatest = () => {
    stickRef.current = true
    setPinned(true)
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header with model dropdown */}
      <header className="flex shrink-0 items-center gap-2 border-b border-line bg-surface px-3 py-2 sm:px-4 lg:justify-between lg:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <h1 className="sr-only lg:not-sr-only lg:text-lg lg:font-semibold">Chat</h1>
          <div className="min-w-0 flex-1 sm:w-64 sm:flex-none lg:w-72">
            <label className="sr-only" htmlFor="chat-model-select">Model</label>
            <Select
              id="chat-model-select"
              className="w-full"
              value={selected}
              onChange={setSelected}
              disabled={busy}
              placeholder="Select a model…"
              options={poolOptions}
            />
          </div>
        </div>
        <button
          type="button"
          onClick={startNewChat}
          className="flex min-h-[44px] shrink-0 items-center rounded-md px-2 text-xs font-medium text-muted hover:bg-surface-2 hover:text-content sm:text-sm"
          aria-label="New chat"
        >
          <span className="sm:hidden">New</span>
          <span className="hidden sm:inline">New chat</span>
        </button>
        <p className="hidden text-xs text-muted lg:block">
          Uses credits (1 credit = 1 token). Earn more on Earn.
        </p>
      </header>

      {/* Main chat area */}
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden" aria-label="Chat">
        {model && (
          <>
            {/* Compact active-model status strip */}
            <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface-2/50 px-3 py-0.5 sm:px-4">
              <span className={`h-2 w-2 shrink-0 rounded-full ${statusDot[model.status]}`} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{model.label}</span>
              <span className="hidden shrink-0 text-xs text-muted sm:inline">The Pool</span>
              {model.capabilities.includes('vision') && (
                <span className="shrink-0 rounded bg-gain/10 px-1.5 py-0.5 text-2xs font-medium text-gain">
                  vision
                </span>
              )}
              {modelHasTools && (
                <span className="shrink-0 rounded bg-accent/10 px-1.5 py-0.5 text-2xs font-medium text-accent">
                  tools
                </span>
              )}
              {modelLocked && <span className="shrink-0 text-xs text-warn">locked</span>}
              {model.status === 'down' && <span className="shrink-0 text-xs text-warn">down</span>}
              <button
                type="button"
                onClick={() => setModelDetailsOpen((open) => !open)}
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-content lg:hidden"
                aria-expanded={modelDetailsOpen}
                aria-controls="chat-model-details"
                aria-label={modelDetailsOpen ? 'Hide model details' : 'Show model details'}
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 11.25h.75v5.25m-.75-8.25h.008v.008H11.25V8.25zm9.75 3.75a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </button>
            </div>
            <div
              id="chat-model-details"
              className={`${modelDetailsOpen ? 'block' : 'hidden'} shrink-0 border-b border-line bg-surface-2/30 px-3 py-2 text-xs text-muted sm:px-4 lg:block`}
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="num">
                  flat {model.flat_rate_credits.toLocaleString('en-US')} cr if usage unreported
                </span>
                {model.capabilities.includes('vision') && <span>Image input supported</span>}
                {modelHasTools && (
                  <span>
                    {toolsEnabled
                      ? 'Browser tools enabled (time, this page)'
                      : 'Tool calling supported — browser tools are off'}
                  </span>
                )}
                {modelLocked && (
                  <span className="text-warn">requires {model.access_tier} tier — upgrade not available yet</span>
                )}
                {model.scoped_only === 1 && (
                  <span>scoped credits only — global balance can&apos;t buy this model</span>
                )}
                {model.status === 'down' && (
                  <span className="text-warn">all configs down — requests will fail free</span>
                )}
              </div>
            </div>
          </>
        )}

        <div className="sr-only" role="status" aria-live="polite">{liveStatus}</div>

        {/* Messages */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            role="log"
            aria-label="Chat messages"
            aria-busy={busy}
            tabIndex={0}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3 sm:p-4"
          >
            {messages.length === 0 ? (
              <div className="flex min-h-full flex-col items-center justify-center gap-3 px-2 text-center text-muted">
                {isStarterAccount && (
                  <div className="w-full max-w-md rounded-xl border border-accent/30 bg-accent/10 px-3 py-2 text-xs text-content">
                    You have {STARTER_CREDITS.toLocaleString('en-US')} starter credits. Ask your first question below — daily check-in earns 50,000 more.
                  </div>
                )}
                <p className="text-base font-medium text-content">What can I help with?</p>
                <p className="max-w-md text-sm">Ask {model?.label ?? 'a model'} anything.</p>
                <div className="grid w-full max-w-md grid-cols-1 gap-2 sm:grid-cols-2">
                  {['Explain quantum entanglement simply', 'Write a Python quicksort', 'Summarize this in 3 bullets', 'Debug this code'].map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => chooseSuggestion(p)}
                      className="flex min-h-[44px] items-center rounded-xl border border-line bg-surface px-3 py-2 text-left text-sm text-muted transition-colors hover:bg-surface-2 hover:text-content"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                {messages.map((m) => {
                  // Tool results belong to the assistant tool cards, not a bubble of their own.
                  if (m.role === 'tool') return null
                  const hasToolCalls = !!m.toolCalls && m.toolCalls.length > 0
                  const hasBubble = !!m.content || !!m.images?.length || !!m.streaming || !!m.error
                  const turnTotal = turnTotals.get(m.id)
                  const isLastMessage = m.id === messages[messages.length - 1]?.id
                  return (
                    <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                      <div className={`flex min-w-0 flex-col gap-1 ${m.role === 'user' ? 'max-w-[88%] sm:max-w-[85%]' : 'max-w-[95%] sm:max-w-[85%]'}`}>
                        {m.role === 'assistant' && (
                          <p className="ml-1 text-xs font-semibold text-accent">
                            {m.model ?? (model?.label ?? 'assistant')}
                          </p>
                        )}
                        {hasBubble && (
                          <div
                            className={`inline-block min-w-0 max-w-full whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-sm [overflow-wrap:anywhere] sm:px-4 ${
                              m.role === 'user' ? 'bg-accent/15 rounded-tr-sm' : 'bg-surface-2 rounded-tl-sm'
                            }`}
                          >
                            {m.images && m.images.length > 0 && (
                              <div className="mb-2 grid grid-cols-2 gap-2">
                                {m.images.map((src, index) => (
                                  <img
                                    key={index}
                                    src={src}
                                    alt={`Attachment ${index + 1}`}
                                    className="h-24 w-24 max-w-full rounded-lg border border-line object-cover sm:h-32 sm:w-32"
                                  />
                                ))}
                              </div>
                            )}
                            {m.content ? (
                              m.role === 'assistant' ? (
                                <ChatMessageContent text={m.content} />
                              ) : (
                                m.content
                              )
                            ) : m.streaming ? (
                              <span role="status" className="text-muted">thinking…</span>
                            ) : null}
                            {m.error && <span className="text-loss">{m.error}</span>}
                          </div>
                        )}
                        {hasToolCalls && (
                          <div className="flex min-w-0 flex-col gap-1.5">
                            {m.toolCalls!.map((call, index) => (
                              <div key={`${call.id}-${index}`} className="min-w-0 rounded-xl border border-line bg-surface px-3 py-2 text-xs">
                                <div className="flex items-center gap-2">
                                  <span className="min-w-0 truncate font-semibold text-content">{call.name}</span>
                                  <span className={call.status === 'running' ? 'text-muted' : call.status === 'done' ? 'text-gain' : 'text-loss'}>
                                    {call.status === 'running' ? 'running…' : call.status === 'done' ? 'done' : 'error'}
                                  </span>
                                </div>
                                <details className="mt-1">
                                  <summary className="flex min-h-[44px] cursor-pointer select-none items-center text-muted">Arguments</summary>
                                  <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-muted">{call.arguments || '{}'}</pre>
                                </details>
                                {call.output !== undefined && (
                                  <details className="mt-1" open={call.status === 'error'}>
                                    <summary className="flex min-h-[44px] cursor-pointer select-none items-center text-muted">Result</summary>
                                    <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-muted">{call.output}</pre>
                                  </details>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                        {m.cost && (
                          <p className="num ml-1 text-xs text-muted">
                            {m.cost.credits == null
                              ? m.cost.status === 'unknown' ? 'billing did not finish' : 'billing pending'
                              : `${m.cost.credits.toLocaleString('en-US')} cr`}
                            <span className="sm:hidden">
                              {billingNote(m.cost)}
                              {m.cost.latencyMs != null ? ` · ${(m.cost.latencyMs / 1000).toFixed(2)}s` : ''}
                            </span>
                            <span className="hidden sm:inline">
                              {m.cost.input != null && m.cost.output != null
                                ? ` — ${m.cost.input.toLocaleString('en-US')} in · ${m.cost.output.toLocaleString('en-US')} out`
                                : ''}
                              {billingNote(m.cost)}
                              {m.cost.latencyMs != null ? ` · ${(m.cost.latencyMs / 1000).toFixed(2)}s` : ''}
                              {m.cost.firstTokenMs != null ? ` · first token ${(m.cost.firstTokenMs / 1000).toFixed(2)}s` : ''}
                              {m.cost.tokensPerSec != null ? ` · ${Math.round(m.cost.tokensPerSec)} tok/s` : ''}
                            </span>
                            {turnTotal && (
                              <span className="block sm:inline">
                                {' · '}turn total {turnTotal.credits.toLocaleString('en-US')} cr across {turnTotal.calls} calls
                              </span>
                            )}
                          </p>
                        )}
                        {m.role === 'assistant' && m.content && !m.streaming && (
                          <div className="ml-1 flex flex-wrap items-center gap-1 text-xs text-muted">
                            <button
                              type="button"
                              onClick={() => copyAnswer(m)}
                              className="flex min-h-[44px] items-center px-1 text-accent hover:underline"
                            >
                              {copiedMessageId === m.id ? 'Copied' : 'Copy'}
                            </button>
                            {isLastMessage && (
                              <button
                                type="button"
                                onClick={() => editPromptFrom(m.id)}
                                className="flex min-h-[44px] items-center px-1 text-accent hover:underline"
                              >
                                Edit prompt
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {/* Ad slot between messages and composer - desktop (auto-ads mode) */}
            <div className="hidden px-4 py-2 lg:block" aria-label="Advertisement">
              <AdSlot format="horizontal" className="mx-auto max-w-2xl" />
            </div>
          </div>

          {!pinned && messages.length > 0 && (
            <button
              type="button"
              onClick={messageScrollToLatest}
              className="btn-secondary absolute bottom-3 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap shadow-lg"
            >
              Jump to latest ↓
            </button>
          )}
        </div>

        {/* Banner */}
        {banner && (
          <div
            role="alert"
            className={`flex shrink-0 flex-col gap-1 border-t border-line px-3 py-2 text-xs sm:px-4 sm:text-sm ${banner.kind === 'err' ? 'text-loss-text' : 'text-warn-text'} bg-surface/50`}
          >
            <div className="flex items-start gap-2">
              <span className="min-w-0 flex-1 break-words leading-relaxed">{banner.text}</span>
              <button
                type="button"
                onClick={() => setBanner(null)}
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-content"
                aria-label="Dismiss message"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            {(banner.action || (!busy && retryAvailable)) && (
              <div className="-mt-2 flex flex-wrap items-center gap-2">
                {banner.action && (banner.action.to ? (
                  <Link to={banner.action.to} className="inline-flex min-h-[44px] items-center px-1 text-accent hover:underline">
                    {banner.action.label}
                  </Link>
                ) : (
                  <button type="button" onClick={banner.action.onClick} className="inline-flex min-h-[44px] items-center px-1 text-accent hover:underline">
                    {banner.action.label}
                  </button>
                ))}
                {!busy && retryAvailable && (
                  <button type="button" onClick={restoreFailedDraft} className="inline-flex min-h-[44px] items-center px-1 text-accent hover:underline">
                    Restore failed prompt
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Low balance warning */}
        {user.balance_credits < 100_000 && !lowBalanceDismissed && !isStarterAccount && (
          <div
            role="status"
            className="flex shrink-0 items-center gap-1 border-t border-line bg-surface/50 px-3 text-xs text-warn-text sm:px-4 sm:text-sm"
          >
            <span className="min-w-0 flex-1 py-2">
              Low balance: <Credits value={user.balance_credits} /> cr
              <span className="hidden sm:inline"> — your streak check-in gives +50,000 cr.</span>
            </span>
            <Link to="/earn" className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center px-1 text-accent hover:underline">
              Earn
            </Link>
            <button
              type="button"
              onClick={() => setLowBalanceDismissed(true)}
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-content"
              aria-label="Dismiss low balance warning"
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}

        {/* Composer */}
        <form
          className="flex shrink-0 flex-col gap-2 border-t border-line bg-surface/50 px-3 pt-2 pb-[calc(0.5rem_+_env(safe-area-inset-bottom))] sm:px-4 sm:py-3"
          onSubmit={send}
        >
          {attachments.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              {attachments.map((src, index) => (
                <div key={index} className="relative">
                  <img
                    src={src}
                    alt={`Attachment ${index + 1}`}
                    className="h-16 w-16 rounded-lg border border-line object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => removeAttachment(index)}
                    disabled={busy}
                    className="absolute -right-3 -top-3 flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-40"
                    aria-label={`Remove attachment ${index + 1}`}
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-full border border-line bg-surface text-xs text-muted hover:text-content">
                      ✕
                    </span>
                  </button>
                </div>
              ))}
              <span className="num text-xs text-muted">
                {attachments.length}/{MAX_ATTACHMENTS}
              </span>
            </div>
          )}
          <div>
            <label className="sr-only" htmlFor="chat-input">Message</label>
            <textarea
              ref={inputRef}
              id="chat-input"
              aria-describedby="chat-cost-hint"
              className="input max-h-[160px] min-h-[44px] w-full resize-none overflow-y-auto text-[16px] sm:max-h-[200px] sm:text-sm"
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || typeof window === 'undefined') return
                if (!shouldSubmitOnEnter(window.innerWidth, e.shiftKey)) return
                e.preventDefault()
                void send(e as unknown as FormEvent)
              }}
              placeholder={chatComposerPlaceholder(modelHasVision)}
            />
          </div>
          <div className="flex items-center gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1">
              {modelHasVision && (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(event) => void attachImages(event)}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="shrink-0 px-3"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={busy || attaching || attachments.length >= MAX_ATTACHMENTS}
                    title="Attach images (this model accepts image input)"
                    aria-label="Attach images"
                  >
                    {attaching ? 'Reading…' : 'Attach'}
                  </Button>
                </>
              )}
              {modelHasTools && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="shrink-0 px-3"
                  onClick={() => setToolsEnabled((enabled) => !enabled)}
                  disabled={busy}
                  aria-pressed={toolsEnabled}
                  title={toolsEnabled
                    ? 'Browser tools are on: the model can ask for the current time and page info'
                    : 'Browser tools are off'}
                >
                  <span className="sm:hidden">{toolsEnabled ? 'Tools on' : 'Tools off'}</span>
                  <span className="hidden sm:inline">{toolsEnabled ? 'Tools: on' : 'Tools: off'}</span>
                </Button>
              )}
              {failedDraft && (
                <button
                  type="button"
                  onClick={restoreFailedDraft}
                  disabled={busy}
                  className="min-h-[44px] min-w-0 truncate px-1 text-sm text-accent hover:underline disabled:opacity-50"
                >
                  <span className="sm:hidden">Restore</span>
                  <span className="hidden sm:inline">Restore draft</span>
                </button>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {busy ? (
                <Button type="button" variant="secondary" onClick={stop} title="Stop (Esc) — flat-rate charge may apply">Stop</Button>
              ) : (
                <Button
                  type="submit"
                  disabled={!canSend}
                  aria-describedby={showSendBlockReason ? 'send-block-reason' : undefined}
                  title={canSend ? 'Send message' : sendBlockReason}
                >
                  Send
                </Button>
              )}
            </div>
          </div>
          <p id="chat-cost-hint" className="num px-1 text-xs text-muted">
            {formatChatCostHint(user.balance_credits, costEstimate)}
          </p>
          {showSendBlockReason && (
            <p id="send-block-reason" role="status" className="px-1 text-xs text-warn">
              {sendBlockReason}
            </p>
          )}
          {modelHasTools && (
            <p className="px-1 text-2xs text-muted">
              Browser tools can read the time and this page&apos;s title/address only.
            </p>
          )}
        </form>
        <p className="num hidden shrink-0 px-4 pb-3 text-xs text-muted min-[768px]:block">
          spendable: <Credits value={user.balance_credits} /> cr · Enter sends, Shift+Enter for a new line · Esc stops
        </p>
      </section>
      {ConfirmModal}
    </div>
  )
}
