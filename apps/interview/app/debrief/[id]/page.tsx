'use client'

export const dynamic = 'force-dynamic'
export const runtime = 'edge'

import { useEffect, useState } from 'react'
import { ROUND_DEFS } from '../../../lib/questions'
import { getDebrief } from '../../../lib/sessions'

interface ReviewLLM {
  score: number
  band: 'Strong' | 'Developing' | 'Needs work'
  strengths: string[]
  improvements: string[]
  memory: { title: string; star: string; tags: string[] }[]
  improvedAnswers: { question: string; improved: string }[]
}

const PROMPTS = [
  { id: 'asked', label: 'What did they actually ask?', placeholder: 'Real questions, in their words...' },
  { id: 'stumped', label: 'What stumped you?', placeholder: 'Where did you blank or ramble?' },
  { id: 'change', label: 'One thing to change next time', placeholder: 'Be specific...' },
]

const bandColor: Record<string, string> = {
  'Strong': 'var(--accent-2)',
  'Developing': 'var(--amber)',
  'Needs work': 'var(--red)',
}

async function fetchReview(role: string, jd: string, qa: any[], notes: string, stories: any[]): Promise<ReviewLLM | null> {
  try {
    const res = await fetch('/api/llm', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ task: 'review', role, jd, qa, notes, stories }),
      signal: AbortSignal.timeout(45000),
    })
    if (!res.ok) return null
    const data = await res.json()
    if (data?.ok && data.review) return data.review as ReviewLLM
    return null
  } catch { return null }
}

function fallbackReview(answers: any[], fields: Record<string, string>): ReviewLLM {
  const words = answers.reduce((n, a) => n + (a.answer ? a.answer.trim().split(/\s+/).length : 0), 0)
  const score = Math.max(40, Math.min(85, 40 + Math.floor(words / 20)))
  return {
    score,
    band: score >= 75 ? 'Strong' : score >= 55 ? 'Developing' : 'Needs work',
    strengths: ['Completed the full interview loop.'],
    improvements: [
      fields.stumped || 'Add concrete metrics to your answers.',
      fields.change || 'Structure responses with a clear framework (STAR).',
      'Lead with the result, then the story.',
    ].filter(Boolean) as string[],
    memory: [],
    improvedAnswers: [],
  }
}

function Step({ n, label, state }: { n: string; label: string; state: 'done' | 'active' | 'todo' }) {
  const isDone = state === 'done'
  const isActive = state === 'active'
  return (
    <div className="flex items-center gap-2">
      <span className="w-7 h-7 rounded-full inline-flex items-center justify-center text-[13px] font-semibold shrink-0" style={{
        background: isDone ? 'var(--accent-2)' : isActive ? 'var(--ink)' : 'transparent',
        color: isDone || isActive ? '#fff' : 'var(--muted)',
        border: isDone || isActive ? 'none' : '1px solid var(--border)',
        boxShadow: isActive ? '0 0 0 3px rgba(99,102,241,0.2)' : 'none'
      }}>
        {isDone ? '✓' : n}
      </span>
      <span className="text-[13px] font-medium whitespace-nowrap" style={{ color: isDone ? 'var(--accent-2)' : isActive ? 'var(--ink)' : 'var(--muted)' }}>{label}</span>
    </div>
  )
}

export default function DebriefPage({ params }: { params: { id: string } }) {
  const [fields, setFields] = useState<Record<string, string>>({})
  const [hardestRound, setHardestRound] = useState('')
  const [roundNames, setRoundNames] = useState<string[]>(ROUND_DEFS.map((r) => r.name))
  const [saved, setSaved] = useState(false)
  const [showReflection, setShowReflection] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [review, setReview] = useState<ReviewLLM | null>(null)
  const [sessionJd, setSessionJd] = useState('')
  const [sessionRole, setSessionRole] = useState('')

  useEffect(() => {
    const refRaw = localStorage.getItem('refinements:' + params.id)
    const ref = refRaw ? JSON.parse(refRaw) : {}
    try {
      const s = JSON.parse(localStorage.getItem('session:' + params.id) || '{}')
      const names = (s.selectedRounds ?? ['all']).includes('all')
        ? ROUND_DEFS.map((r) => r.name)
        : ROUND_DEFS.filter((r) => (s.selectedRounds as string[]).includes(r.id)).map((r) => r.name)
      setRoundNames(names); setHardestRound(names[0] || '')
      if (s.jd) setSessionJd(s.jd)
      if (s.role) setSessionRole(s.role)
      if (s.review) {
        const merged = {
          ...s.review,
          improvedAnswers: (s.review.improvedAnswers || []).map((a: any) => ref[a.question] ? { ...a, improved: ref[a.question] } : a),
        }
        setReview(merged as ReviewLLM)
      }
    } catch {}
    const d = getDebrief(params.id)
    if (d) {
      setFields({ asked: d.asked || '', stumped: d.stumped || '', change: d.change || '' })
      setHardestRound(d.hardestRound || hardestRound)
      setSaved(true)
    } else {
      setShowReflection(true)
    }
  }, [params.id])

  function handleRefined(q: string, improved: string) {
    const ref = JSON.parse(localStorage.getItem('refinements:' + params.id) || '{}')
    ref[q] = improved
    localStorage.setItem('refinements:' + params.id, JSON.stringify(ref))
    const raw = localStorage.getItem('session:' + params.id)
    if (raw) {
      const s = JSON.parse(raw)
      if (s.review?.improvedAnswers) {
        const idx = s.review.improvedAnswers.findIndex((a: any) => a.question === q)
        if (idx >= 0) { s.review.improvedAnswers[idx].improved = improved; localStorage.setItem('session:' + params.id, JSON.stringify(s)) }
      }
    }
  }

  async function saveAndAnalyze() {
    const sessionRaw = localStorage.getItem('session:' + params.id)
    const session = sessionRaw ? JSON.parse(sessionRaw) : null
    localStorage.setItem('debrief:' + params.id, JSON.stringify({ ...fields, hardestRound, savedAt: new Date().toISOString() }))
    setSaved(true); setShowReflection(false); setAnalyzing(true)

    const qa = (session?.answers || []).map((a: any) => ({ round: a.roundName, question: a.question, answer: a.answer }))
    const notes = `Asked: ${fields.asked || '-'}\nStumped: ${fields.stumped || '-'}\nChange: ${fields.change || '-'}\nHardest round: ${hardestRound}`
    const storiesRaw = localStorage.getItem('stories')
    const allStories = storiesRaw ? JSON.parse(storiesRaw) : []
    const existingStories = allStories.filter((s: any) => s.sessionId !== params.id)

    const r = (await fetchReview(session?.role || '', session?.jd || '', qa, notes, existingStories)) || fallbackReview(session?.answers || [], fields)

    const ref = JSON.parse(localStorage.getItem('refinements:' + params.id) || '{}')
    if (r.improvedAnswers) {
      r.improvedAnswers = r.improvedAnswers.map((a) => ref[a.question] ? { ...a, improved: ref[a.question] } : a)
    }
    setReview(r)
    setAnalyzing(false)

    if (r.memory?.length) {
      const raw = localStorage.getItem('stories')
      const arr = raw ? JSON.parse(raw) : []
      const normalize = (s: string) => s.toLowerCase().trim().replace(/\s+/g, ' ')
      const newStories = r.memory.map((m) => ({ id: `${params.id}_${normalize(m.title).slice(0,24)}`, sessionId: params.id, title: m.title, star: m.star, tags: m.tags || [] }))
      const merged = [...arr]
      for (const ns of newStories) {
        const idx = merged.findIndex(s => normalize(s.title) === normalize(ns.title))
        if (idx >= 0) {
          const existing = merged[idx]
          const mergedTags = Array.from(new Set([...(existing.tags||[]), ...(ns.tags||[])]))
          merged[idx] = {
            ...existing,
            star: ns.star && ns.star.length > (existing.star||'').length ? ns.star : existing.star,
            tags: mergedTags,
            sessionId: existing.sessionId,
          }
        } else {
          merged.push(ns)
        }
      }
      localStorage.setItem('stories', JSON.stringify(merged))
    }
    if (sessionRaw) {
      const s = JSON.parse(sessionRaw); s.review = r
      localStorage.setItem('session:' + params.id, JSON.stringify(s))
    }
  }

  const memoryN = review?.memory.length || 0

  return (
    <main className="max-w-[640px] mx-auto px-5 py-14 rise">
      <h1 className="display-md mb-3">Debrief</h1>
      <p className="body mb-8" style={{ color: 'var(--secondary)' }}>
        Reflect, then we score the session, capture your stories, and rewrite your answers using everything we collected.
      </p>

      {/* State machine signifier — Norman: strong signifier + mapping */}
      <div className="flex items-center gap-1.5 sm:gap-2 mb-10 overflow-x-auto">
        <Step n="1" label="Reflect" state={saved ? 'done' : 'active'} />
        <span className="flex-1 h-px min-w-[16px]" style={{ background: saved ? 'var(--accent-2)' : 'var(--border)' }} />
        <Step n="2" label="Analyze" state={analyzing ? 'active' : review ? 'done' : saved ? 'active' : 'todo'} />
        <span className="flex-1 h-px min-w-[16px]" style={{ background: review ? 'var(--accent-2)' : 'var(--border)' }} />
        <Step n="3" label="Improve" state={review ? 'done' : 'todo'} />
      </div>
      <p className="caption mb-8 -mt-6">
        { !saved ? 'Step 1: add your reflection — then we analyze' : analyzing ? 'Analyzing your session…' : review ? 'All steps complete — your stories are saved' : 'Reflection saved — ready to analyze'}
      </p>

      {/* Reflect */}
      {saved && !showReflection ? (
        <div className="glass-card p-5 mb-8" style={{ borderColor: 'rgba(34,211,238,0.25)' }}>
          <div className="flex justify-between items-start gap-3">
            <div className="min-w-0">
              <p className="field-label mb-2 flex items-center gap-2"><span className="w-2 h-2 rounded-full" style={{ background: 'var(--accent-2)' }} /> Your reflection — saved</p>
              <p className="body truncate" style={{ color: 'var(--secondary)' }}>Asked: {fields.asked || '—'}</p>
              <p className="body truncate" style={{ color: 'var(--secondary)' }}>Stumped: {fields.stumped || '—'}</p>
              <p className="body truncate" style={{ color: 'var(--secondary)' }}>Change: {fields.change || '—'}</p>
              <p className="caption mt-2">Hardest round: {hardestRound}</p>
            </div>
            <button className="btn-glass px-4 py-2 text-[13px] font-medium shrink-0" onClick={() => setShowReflection(true)}>Edit</button>
          </div>
        </div>
      ) : (
        <div className="space-y-6 mb-8">
          {PROMPTS.map((p) => (
            <div key={p.id}>
              <label className="field-label" htmlFor={p.id}>{p.label}</label>
              <textarea id={p.id} rows={3} className="glass-input w-full resize-y" placeholder={p.placeholder}
                value={fields[p.id] || ''} onChange={(e) => setFields((f) => ({ ...f, [p.id]: e.target.value }))} />
            </div>
          ))}
          <div>
            <label className="field-label" htmlFor="round">Which round was hardest?</label>
            <select id="round" value={hardestRound} onChange={(e) => setHardestRound(e.target.value)} className="glass-input w-full">
              {roundNames.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <button onClick={saveAndAnalyze} disabled={analyzing}
            className="btn-glow w-full py-3 text-[17px] font-medium inline-flex items-center justify-center gap-2">
            {analyzing ? 'Analyzing…' : saved ? 'Re-analyze' : 'Save & analyze'}
          </button>
        </div>
      )}

      {review && (
        <div className="space-y-8">
          {/* Score */}
          <div className="glass-card p-8 text-center">
            <div className="display-lg" style={{ color: bandColor[review.band] }}>{review.score}<span className="text-[20px] text-[var(--muted)]">/100</span></div>
            <p className="text-[15px] font-semibold mt-1" style={{ color: bandColor[review.band] }}>{review.band}</p>
          </div>

          {/* Strengths */}
          <div>
            <h2 className="text-[13px] font-semibold uppercase tracking-wider mb-3" style={{ color: 'var(--accent-2)' }}>Strengths</h2>
            <ul className="space-y-2">
              {review.strengths.map((s, i) => <li key={i} className="body" style={{ color: 'var(--secondary)' }}>• {s}</li>)}
            </ul>
          </div>

          {/* Improvements */}
          <div>
            <h2 className="text-[13px] font-semibold uppercase tracking-wider mb-3" style={{ color: 'var(--amber)' }}>What to improve</h2>
            <ul className="space-y-2">
              {review.improvements.map((s, i) => <li key={i} className="body" style={{ color: 'var(--secondary)' }}>• {s}</li>)}
            </ul>
          </div>

          {/* Stories captured */}
          {memoryN > 0 && (
            <div>
              <h2 className="text-[13px] font-semibold uppercase tracking-wider mb-3" style={{ color: 'var(--accent-1)' }}>Stories captured</h2>
              <div className="space-y-3">
                {review.memory.map((m, i) => (
                  <div key={i} className="glass-card p-5">
                    <h3 className="text-[16px] font-semibold mb-1">{m.title}</h3>
                    <p className="body mb-3" style={{ color: 'var(--secondary)' }}>{m.star}</p>
                    <div className="flex gap-1.5 flex-wrap">{m.tags.map((t) => <span key={t} className="chip">{t}</span>)}</div>
                  </div>
                ))}
              </div>
              <p className="caption mt-2">
                Saved {memoryN} {memoryN === 1 ? 'story' : 'stories'} ·{' '}
                <a href="/stories" style={{ color: 'var(--accent-1)' }}>View Stories Library</a>
              </p>
            </div>
          )}

          {/* Improved answers + lazy AI refine */}
          {review.improvedAnswers.length > 0 && (
            <div>
              <h2 className="text-[13px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'var(--accent-2)' }}>Improved answers</h2>
              <p className="caption mb-3">Not up to mark? Expand any answer and refine it with AI.</p>
              <div className="space-y-4">
                {review.improvedAnswers.map((a, i) => (
                  <AnswerChat key={i} question={a.question} initial={a.improved} jd={sessionJd} role={sessionRole} onRefined={handleRefined} />
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <a href={`/cheatsheet/${params.id}`} className="btn-glass px-5 py-2 text-[15px]">View cheatsheet</a>
            <a href="/stories" className="btn-glass px-5 py-2 text-[15px]">Stories Library</a>
            <a href="/memory" className="btn-glass px-5 py-2 text-[15px]">Session History</a>
          </div>
        </div>
      )}
    </main>
  )
}

function AnswerChat({ question, initial, jd, role, onRefined }: {
  question: string; initial: string; jd: string; role: string; onRefined?: (q: string, improved: string) => void
}) {
  const [text, setText] = useState(initial)
  const [msgs, setMsgs] = useState<{ role: 'user' | 'ai'; text: string }[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)

  async function send() {
    const msg = input.trim()
    if (!msg || busy) return
    setMsgs((m) => [...m, { role: 'user', text: msg }])
    setInput('')
    setBusy(true)
    try {
      const storiesRaw = typeof window !== 'undefined' ? localStorage.getItem('stories') : null
      const stories = storiesRaw ? JSON.parse(storiesRaw) : []
      const res = await fetch('/api/llm', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ task: 'refine', role, jd, question, current: text, message: msg, stories }),
        signal: AbortSignal.timeout(30000),
      })
      const data = await res.json()
      const improved = data?.ok ? data.improved : null
      if (improved) {
        setText(improved)
        setMsgs((m) => [...m, { role: 'ai', text: improved }])
        onRefined?.(question, improved)
      } else {
        setMsgs((m) => [...m, { role: 'ai', text: '(could not refine — try rephrasing)' }])
      }
    } catch {
      setMsgs((m) => [...m, { role: 'ai', text: '(could not refine — try rephrasing)' }])
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="glass-card p-5">
      <p className="text-[15px] font-semibold mb-2">{question}</p>
      <p className="body whitespace-pre-wrap mb-3" style={{ color: 'var(--secondary)' }}>{text}</p>

      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={`refine-${question.slice(0,12)}`} className="btn-glass px-4 py-1.5 text-[13px] inline-flex items-center gap-1.5">
        Refine with AI <span aria-hidden>{open ? '∧' : '∨'}</span>
      </button>
      <span className="caption ml-2.5 hidden sm:inline">edits save — re-analyze won’t overwrite</span>

      {open && (
        <div id={`refine-${question.slice(0,12)}`} className="mt-4 space-y-3">
          {msgs.length > 0 && (
            <div className="space-y-2 pl-3 py-2 rounded-lg" style={{ borderLeft: '3px solid var(--accent-2)', background: 'rgba(34,211,238,0.06)' }}>
              {msgs.map((m, i) => (
                <p key={i} className="text-[14px]" style={{ color: m.role === 'user' ? 'var(--ink)' : 'var(--accent-2)' }}>
                  <span className="opacity-60 mr-1.5 font-medium">{m.role === 'user' ? 'You:' : 'AI:'}</span>{m.text}
                </p>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') send() }}
              placeholder="e.g. shorten, add a metric, use STAR" className="glass-input flex-1 text-[14px]" aria-label="Refine instruction" />
            <button onClick={send} disabled={busy || !input.trim()} className="btn-glow px-5 text-[14px] font-medium disabled:opacity-40">{busy ? '…' : 'Improve'}</button>
          </div>
          <p className="caption">Tip: “shorten to 90 seconds” or “add a % impact”</p>
        </div>
      )}
    </div>
  )
}
