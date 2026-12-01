export interface ChatMsg {
  role: 'system' | 'user' | 'assistant'
  content: string
}

const BASE = 'https://api.mistral.ai/v1/chat/completions'

export async function chatJSON<T = any>(
  messages: ChatMsg[],
  opts: { model?: string; timeoutMs?: number; temperature?: number } = {}
): Promise<T> {
  const key = process.env.MISTRAL_API_KEY
  if (!key) throw new Error('MISTRAL_API_KEY missing')
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 20000)
  try {
    const res = await fetch(BASE, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: opts.model ?? 'mistral-small-latest',
        messages,
        temperature: opts.temperature ?? 0.4,
        response_format: { type: 'json_object' },
      }),
      signal: ctrl.signal,
    })
    if (!res.ok) throw new Error(`mistral ${res.status}`)
    const data = await res.json()
    const content = data?.choices?.[0]?.message?.content ?? ''
    return JSON.parse(stripFences(content)) as T
  } finally {
    clearTimeout(timer)
  }
}

function stripFences(s: string): string {
  const m = s.match(/```(?:json)?([\s\S]*?)```/)
  return (m ? m[1] : s).trim()
}
