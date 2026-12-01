'use client'

export const dynamic = 'force-dynamic'

import { useEffect, useState } from 'react'
import { listSessions, SessionCard } from '../../lib/sessions'
import { IconPlus } from '../../components/Icons'

export default function HistoryPage() {
  const [sessions, setSessions] = useState<SessionCard[]>([])
  useEffect(() => { setSessions(listSessions()) }, [])

  return (
    <main className="max-w-[840px] mx-auto px-5 py-14 rise">
      <div className="flex justify-between items-baseline mb-10">
        <h1 className="display-md">Session History</h1>
        <div className="flex gap-3">
          <a href="/stories" className="btn-glass text-[15px]">Stories Library</a>
          <a href="/prep" className="btn-plain text-[15px]">New prep</a>
        </div>
      </div>

      {sessions.length === 0 ? (
        <div className="space-y-6">
          <div className="glass-card p-14 text-center">
            <p className="display-md mb-3" style={{ fontSize: '24px' }}>No sessions yet.</p>
            <p className="body mb-9" style={{ color: 'var(--secondary)' }}>Start a prep and your past interviews appear here. Stories are built during debrief.</p>
            <div className="flex justify-center gap-3 flex-wrap">
              <a href="/prep" className="btn-glow inline-flex items-center gap-2 px-7 py-2.5 text-[17px] font-medium">
                <IconPlus size={15} /> Start a prep session
              </a>
              <a href="/stories" className="btn-glass px-5 py-2.5 text-[15px]">Stories Library</a>
            </div>
          </div>
          {/* Feedforward — what a session looks like (both agree) */}
          <div>
            <p className="field-label mb-3">What you’ll get — sample</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <article className="glass-card p-6 opacity-90" style={{ borderColor: 'rgba(99,102,241,0.18)' }}>
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-[17px] font-semibold">Senior PM · fintech — sample</h2>
                  <span className="chip" style={{ borderColor: 'var(--accent-1)', color: 'var(--accent-1)' }}>sample</span>
                </div>
                <p className="caption mt-1 mb-4">Today · 5 answers · cheatsheet ready · 2 stories</p>
                <div className="flex gap-1.5 flex-wrap mb-3">
                  <span className="chip">Practice</span><span className="chip">Cheatsheet</span><span className="chip" style={{ borderColor: 'var(--accent-2)', color: 'var(--accent-2)' }}>reviewed</span>
                </div>
                <p className="caption" style={{ color: 'var(--secondary)' }}>Tap any session → Practice again, open cheatsheet, or debrief.</p>
              </article>
              <article className="glass-card p-6 flex flex-col justify-center">
                <p className="text-[15px] font-medium mb-2">One loop, end-to-end</p>
                <p className="caption" style={{ color: 'var(--secondary)' }}>Paste JD → 4 rounds → cheatsheet → debrief → stories. All stays in this browser.</p>
                <button onClick={() => {
                  const id='s_sample_'+Date.now().toString(36);
                  localStorage.setItem('session:'+id, JSON.stringify({id, jd:`Senior PM — Fintech Payments\nLead 0→1 payments checkout — roadmap, A/B, activation`, role:`Senior PM, 5 yrs fintech`, createdAt:new Date().toISOString(), schema:3, selectedRounds:['all'], answers:[]}));
                  window.location.href='/prep/'+id;
                }} className="btn-glow mt-4 py-2.5 text-[14px] font-medium">Try sample — 2 min</button>
              </article>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2">
          {sessions.map((s) => (
            <article key={s.id} className="glass-card p-6">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-[17px] font-semibold">{s.role || 'Practice session'}</h2>
            <div className="flex gap-1.5 flex-wrap justify-end">
              {s.hasReview && <span className="chip" style={{ borderColor: 'var(--accent-2)', color: 'var(--accent-2)' }}>reviewed</span>}
              {s.memoryCount > 0 && <span className="chip" style={{ borderColor: 'var(--accent-1)', color: 'var(--accent-1)' }}>{s.memoryCount} {s.memoryCount === 1 ? 'story' : 'stories'}</span>}
            </div>
          </div>
              <p className="caption mt-1 mb-4">{new Date(s.createdAt).toLocaleDateString()} · {s.answerCount} answers{s.hasCheatsheet ? ' · cheatsheet ready' : ''}</p>
              <div className="flex gap-2 flex-wrap">
                <a href={`/prep/${s.id}`} className="btn-glass px-4 py-1.5 text-[14px]">Practice</a>
                {s.hasCheatsheet && <a href={`/cheatsheet/${s.id}`} className="btn-glass px-4 py-1.5 text-[14px]">Cheatsheet</a>}
                <a href={`/debrief/${s.id}`} className="btn-glass px-4 py-1.5 text-[14px]">Debrief</a>
              </div>
            </article>
          ))}
        </div>
      )}
    </main>
  )
}
