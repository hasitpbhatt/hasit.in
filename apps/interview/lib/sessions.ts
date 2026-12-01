export interface SessionCard {
  id: string
  role: string
  createdAt: string
  hasCheatsheet: boolean
  hasDebrief: boolean
  hasReview: boolean
  memoryCount: number
  answerCount: number
}

function countMemories(sessionId: string): number {
  try {
    const raw = localStorage.getItem('stories')
    if (!raw) return 0
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr.filter((s: any) => s.sessionId === sessionId).length : 0
  } catch {
    return 0
  }
}

export function listSessions(): SessionCard[] {
  if (typeof window === 'undefined') return []
  const out: SessionCard[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (!k || !k.startsWith('session:')) continue
    try {
      const s = JSON.parse(localStorage.getItem(k) || '{}')
      if (s.schema !== 3) continue
      out.push({
        id: s.id,
        role: s.role || 'Practice session',
        createdAt: s.createdAt || '',
        hasCheatsheet: !!s.llm,
        hasDebrief: !!localStorage.getItem('debrief:' + s.id),
        hasReview: !!s.review,
        memoryCount: countMemories(s.id),
        answerCount: (s.answers || []).length,
      })
    } catch {}
  }
  return out.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
}

export function getDebrief(id: string) {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem('debrief:' + id)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}
