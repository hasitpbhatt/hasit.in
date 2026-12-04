import { useState, useEffect } from 'react'
import { ROUND_DEFS } from '../../lib/questions'
import { listSessions, SessionCard } from '../../lib/sessions'
import { IconArrowRight, IconBriefcase, IconUser } from '../../components/Icons'
import { signOut } from '../auth'

const ALL = ['all', ...ROUND_DEFS.map((r) => r.id)]

const SAMPLE_JD = `Senior Product Manager — Fintech Payments (Sample)
Lead 0→1 payments checkout: own roadmap, partner eng/design, define activation & drop-off metrics, run A/Bs, 5+ yrs PM, SQL, fintech. JD keywords: roadmap, 0→1, A/B, activation, payments.`
const SAMPLE_ROLE = `Senior PM, 5 yrs fintech
Led 0→1 payments, cut drop-off 30%, owned roadmap for 12 eng`

export default function PrepPage() {
  const [jd, setJd] = useState('')
  const [link, setLink] = useState('')
  const [role, setRole] = useState('')
  const [fetchMsg, setFetchMsg] = useState('')
  const [fetchBusy, setFetchBusy] = useState(false)
  const [jdPrev, setJdPrev] = useState<string | null>(null)
  const [sel, setSel] = useState<string[]>(['all'])
  const [sessions, setSessions] = useState<SessionCard[]>([])

  useEffect(() => {
    const keep: string[] = []
    Object.keys(localStorage)
      .filter((k) => k.startsWith('session:'))
      .forEach((k) => {
        try {
          const s = JSON.parse(localStorage.getItem(k) || '{}')
          if (s.schema !== 3) localStorage.removeItem(k)
          else keep.push(k)
        } catch { localStorage.removeItem(k) }
      })
    setSessions(listSessions())
  }, [])

  function toggleRound(id: string) {
    setSel((prev) => {
      if (id === 'all') return ['all']
      const withoutAll = prev.filter((x) => x !== 'all')
      if (withoutAll.includes(id)) {
        const next = withoutAll.filter((x) => x !== id)
        return next.length ? next : ['all']
      }
      const next = [...withoutAll, id]
      return next.length === ROUND_DEFS.length ? ['all'] : next
    })
  }

  async function fetchLink() {
    if (!link.trim()) return
    setFetchBusy(true)
    setFetchMsg('Fetching\u2026')
    const prevJd = jd
    try {
      const res = await fetch('/api/jd/fetch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: link }),
      })
      if (!res.ok) throw new Error()
      const data = await res.json()
      if (data.text) {
        setJdPrev(prevJd)
        setJd((prev) => (prev ? prev + '\n\n' : '') + data.text.slice(0, 6000))
        setFetchMsg('Added below \u2014 edit anything mis-parsed.')
      } else throw new Error()
    } catch { setFetchMsg('Link blocked. Just paste the text above') }
    finally { setFetchBusy(false) }
  }

  function undoFetch() {
    if (jdPrev !== null) { setJd(jdPrev); setJdPrev(null); setFetchMsg('Reverted.') }
  }

  function start() {
    const id = 's_' + Date.now().toString(36)
    localStorage.setItem('session:' + id, JSON.stringify({
      id, jd, role, createdAt: new Date().toISOString(), schema: 3, selectedRounds: sel, answers: [],
    }))
    window.location.href = `/prep/${id}`
  }

  function startSample() {
    const id = 's_sample_' + Date.now().toString(36)
    localStorage.setItem('session:' + id, JSON.stringify({
      id, jd: SAMPLE_JD, role: SAMPLE_ROLE, createdAt: new Date().toISOString(), schema: 3, selectedRounds: ['all'], answers: [],
    }))
    window.location.href = `/prep/${id}`
  }

  const jdReady = jd.trim().length > 0

  return (
    <main className="max-w-[920px] mx-auto px-5 py-14 rise">
      <div className="flex justify-between items-baseline mb-10">
        <h1 className="display-md">New prep</h1>
        <div className="flex items-baseline gap-4">
          <button onClick={signOut} className="btn-plain text-[15px]">Sign out</button>
          <a href="/memory" className="btn-plain text-[15px]">Session History</a>
        </div>
      </div>

      {sessions.length > 0 ? (
        <section className="mb-12">
          <p className="field-label mb-3">Recent sessions</p>
          <div className="grid gap-4 sm:grid-cols-2">
            {sessions.slice(0, 4).map((s) => (
              <article key={s.id} className="glass-card p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[16px] font-semibold truncate">{s.role || 'Practice session'}</h2>
                  {s.hasDebrief && <span className="chip" style={{ borderColor: 'var(--accent-2)', color: 'var(--accent-2)' }}>debriefed</span>}
                </div>
                <p className="caption mt-1 mb-3">{new Date(s.createdAt).toLocaleDateString()} · {s.answerCount} answers</p>
                <div className="flex gap-2 flex-wrap">
                  <a href={`/prep/${s.id}`} className="btn-glass px-4 py-1.5 text-[14px]">Practice</a>
                  {s.hasCheatsheet && <a href={`/cheatsheet/${s.id}`} className="btn-glass px-4 py-1.5 text-[14px]">Cheatsheet</a>}
                  <a href={`/debrief/${s.id}`} className="btn-glass px-4 py-1.5 text-[14px]">Debrief</a>
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : (
        /* Feedforward sample — Norman conceptual model + Jobs magic (zero-config try) */
        <section className="mb-12">
          <p className="field-label mb-3">Try without pasting — see the journey</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <article className="glass-card p-5" style={{ borderColor: 'rgba(99,102,241,0.18)' }}>
              <div className="flex items-center justify-between gap-2 mb-1">
                <h2 className="text-[16px] font-semibold truncate">Sample: Senior PM · fintech</h2>
                <span className="chip" style={{ borderColor: 'var(--accent-1)', color: 'var(--accent-1)' }}>sample</span>
              </div>
              <p className="caption mt-1 mb-3">Today · 5 answers · cheatsheet ready → debrief → 2 stories</p>
              <div className="flex gap-1.5 flex-wrap mb-3">
                <span className="chip">Practice</span><span className="chip">Cheatsheet</span><span className="chip">Debrief</span><span className="chip">Stories</span>
              </div>
              <p className="caption mb-3" style={{ color: 'var(--secondary)' }}>Practice → cheatsheet → debrief → stories. That’s the loop you’ll get.</p>
              <button onClick={startSample} className="btn-glow w-full py-2.5 text-[14px] font-medium inline-flex items-center justify-center gap-2">Try sample interview — 2 min <IconArrowRight size={14} /></button>
            </article>
            <article className="glass-card p-5 flex flex-col justify-center">
              <p className="text-[15px] font-medium mb-2">How it works</p>
              <ol className="caption space-y-1.5 list-decimal pl-4" style={{ color: 'var(--secondary)' }}>
                <li>Paste JD + one line about you</li>
                <li>Answer one question at a time — voice or type</li>
                <li>Get cheatsheet + debrief + reusable stories</li>
              </ol>
              <p className="caption mt-3">Or paste your own JD below — same flow.</p>
            </article>
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Zone A — Their requirement (external) */}
        <section className="glass-card p-6" style={{ borderLeft: '3px solid var(--accent-1)' }}>
          <div className="flex items-center gap-2.5 mb-1" style={{ color: 'var(--accent-1)' }}>
            <IconBriefcase size={20} />
            <h2 className="text-[19px] font-semibold">What they&apos;re hiring for</h2>
          </div>
          <p className="field-label mb-3">The job requirement</p>
          <p className="caption mb-4">Paste the posting. This is what the company requires — we build your questions from it.</p>

          <textarea id="jd" value={jd} onChange={(e) => setJd(e.target.value)} rows={8}
            className="glass-input w-full resize-y mb-3" placeholder="Paste JD text here..." />

          <div className="flex gap-2">
            <input value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') fetchLink() }}
              placeholder="...or paste a career page link" className="glass-input flex-1" aria-label="Career page link" />
            <button onClick={fetchLink} disabled={fetchBusy || !link.trim()} className="btn-glass px-5 text-[15px] disabled:opacity-40" aria-busy={fetchBusy}>{fetchBusy ? 'Fetching…' : 'Fetch'}</button>
          </div>
          {fetchMsg && (
            <p className="text-sm mt-2 flex items-center gap-2 flex-wrap" style={{ color: fetchMsg.startsWith('Link') ? 'var(--amber)' : 'var(--accent-2)' }}>{fetchMsg} {jdPrev !== null && fetchMsg.startsWith('Added') && <button onClick={undoFetch} className="underline text-[13px]" style={{ color: 'var(--ink)' }}>Undo</button>}</p>
          )}
        </section>

        {/* Zone B — About you (internal) */}
        <section className="glass-card p-6" style={{ borderLeft: '3px solid var(--accent-2)' }}>
          <div className="flex items-center gap-2.5 mb-1" style={{ color: 'var(--accent-2)' }}>
            <IconUser size={20} />
            <h2 className="text-[19px] font-semibold">About you</h2>
          </div>
          <p className="field-label mb-3">Your resume in a line</p>
          <p className="caption mb-4">This is about YOU, not the job. Role, years, domain, a key win — helps us grade the fit.</p>

          <textarea id="role" value={role} onChange={(e) => setRole(e.target.value)} rows={3}
            className="glass-input w-full resize-y"
            placeholder={'e.g.\nSenior PM, 5 yrs fintech\nLed 0→1 payments, cut drop-off 30%'} />
        </section>
      </div>

      <p className="caption text-center mt-6">We rehearse the gap between what they require and who you are.</p>

      <p className="field-label mt-10">Rounds to practice</p>
      <div className="seg">
        {ALL.map((id) => (
          <button key={id} onClick={() => toggleRound(id)}
            className={`seg-item${sel.includes(id) ? ' active' : ''}`}>
            {id === 'all' ? 'Full loop' : ROUND_DEFS.find((r) => r.id === id)!.label}
          </button>
        ))}
      </div>

      <button onClick={start} disabled={!jdReady} aria-disabled={!jdReady}
        className="btn-glow w-full py-3.5 text-[17px] font-medium mt-12 inline-flex items-center justify-center gap-2 disabled:opacity-40">
        Start Interview <IconArrowRight size={16} />
      </button>
      {!jdReady ? (
        <p className="caption text-center mt-3" style={{ color: 'var(--amber)' }}>Paste the job posting above to start — we build your questions from it.</p>
      ) : (
        <p className="caption text-center mt-3" style={{ color: 'var(--accent-2)' }}>Ready — questions will be tailored to this posting</p>
      )}
      <p className="caption text-center mt-2">~15 min · voice optional · tailored by AI from the job + your profile</p>
    </main>
  )
}
