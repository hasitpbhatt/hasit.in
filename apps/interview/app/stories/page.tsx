'use client'

export const dynamic = 'force-dynamic'

import { useEffect, useMemo, useState } from 'react'
import { listSessions } from '../../lib/sessions'

interface Story {
  id: string
  sessionId: string
  title: string
  star: string
  tags: string[]
}

export default function StoriesPage() {
  const [stories, setStories] = useState<Story[]>([])
  const [query, setQuery] = useState('')
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editStar, setEditStar] = useState('')
  const [editTags, setEditTags] = useState('')
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null)

  useEffect(() => {
    const raw = localStorage.getItem('stories')
    const arr = raw ? JSON.parse(raw) : []
    const sorted = arr.sort((a: Story, b: Story) => (b.id || '').localeCompare(a.id || ''))
    setStories(sorted)
  }, [])

  const tags = useMemo(() => {
    const s = new Set<string>()
    stories.forEach(st => st.tags?.forEach(t => s.add(t)))
    return Array.from(s).sort()
  }, [stories])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return stories.filter(st => {
      const matchesQ = !q || st.title.toLowerCase().includes(q) || st.star.toLowerCase().includes(q) || st.tags.some(t => t.toLowerCase().includes(q))
      const matchesTag = !tagFilter || st.tags.includes(tagFilter)
      return matchesQ && matchesTag
    })
  }, [stories, query, tagFilter])

  function saveStories(list: Story[]) {
    localStorage.setItem('stories', JSON.stringify(list))
    setStories([...list])
  }

  function startEdit(st: Story) {
    setEditing(st.id)
    setEditTitle(st.title)
    setEditStar(st.star)
    setEditTags(st.tags.join(', '))
  }

  function saveEdit() {
    if (!editing) return
    const list = stories.map(st => st.id === editing ? {
      ...st,
      title: editTitle,
      star: editStar,
      tags: editTags.split(',').map(t => t.trim()).filter(Boolean)
    } : st)
    saveStories(list)
    setEditing(null)
  }

  function deleteStory(id: string) {
    const list = stories.filter(st => st.id !== id)
    saveStories(list)
  }

  function copyStory(st: Story) {
    navigator.clipboard.writeText(`${st.title}\n\n${st.star}`)
  }

  return (
    <main className="max-w-[960px] mx-auto px-5 py-14 rise">
      <div className="flex items-baseline justify-between gap-4 mb-2">
        <h1 className="display-md">Stories Library</h1>
        <a href="/prep" className="btn-glow px-5 py-2 text-[15px] font-medium">New prep</a>
      </div>
      <p className="caption mb-8" style={{ color: 'var(--secondary)' }}>STAR stories extracted during debrief — reusable, tagged, linked to the session that created them.</p>

      <div className="glass-card p-5 mb-8 space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1">
            <label htmlFor="story-search" className="field-label sr-only">Search stories</label>
            <input id="story-search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search stories, tags, or content…" className="glass-input w-full" aria-label="Search stories" />
          </div>
          <div className="sm:w-[220px]">
            <label htmlFor="tag-filter" className="field-label sr-only">Filter by tag</label>
            <select id="tag-filter" value={tagFilter || ''} onChange={e => setTagFilter(e.target.value || null)} className="glass-input w-full" aria-label="Filter by tag">
              <option value="">All tags</option>
              {tags.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <a href="/memory" className="btn-glass px-4 py-2 text-[14px] whitespace-nowrap">Session History</a>
        </div>
        <p className="caption">{filtered.length} {filtered.length === 1 ? 'story' : 'stories'} {query || tagFilter ? '· filtered' : `· ${tags.length} tags`}</p>
      </div>

      {filtered.length === 0 ? (
        <div className="space-y-6">
          <div className="glass-card p-14 text-center">
            <p className="display-md mb-3" style={{ fontSize: '24px' }}>No stories yet.</p>
            <p className="body mb-4" style={{ color: 'var(--secondary)' }}>Complete a debrief — we’ll extract STAR stories here for reuse.</p>
            <p className="caption mb-8" style={{ color: 'var(--muted)' }}>A STORY = one reusable STAR experience — Situation, Task, Action, Result — tagged for search.</p>
            <a href="/prep" className="btn-glow inline-flex items-center px-7 py-2.5 text-[17px] font-medium">Start a prep session</a>
          </div>
          {/* Feedforward samples — both agree: show don’t just tell */}
          <div>
            <p className="field-label mb-3">What a story looks like — samples</p>
            <div className="grid gap-4 md:grid-cols-2">
              <article className="glass-card p-6 opacity-90" style={{ borderColor: 'rgba(34,211,238,0.15)' }}>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <h2 className="text-[16px] font-semibold">Cut checkout drop-off 30%</h2>
                  <span className="chip" style={{ color: 'var(--accent-1)' }}>sample</span>
                </div>
                <p className="body mb-3" style={{ color: 'var(--secondary)', fontSize: '15px' }}>S: checkout drop &gt;40%. T: own 0→1 payments. A: mapped funnel, ran 3 A/Bs, shipped one-click. R: drop-off 42→29% in 6 wks, activation +18%.</p>
                <div className="flex gap-1.5 flex-wrap">
                  <span className="chip">payments</span><span className="chip">0→1</span><span className="chip">A/B</span>
                </div>
                <p className="caption mt-3">Session: sample · <span style={{ color: 'var(--accent-2)' }}>View debrief</span></p>
              </article>
              <article className="glass-card p-6 opacity-90" style={{ borderColor: 'rgba(99,102,241,0.15)' }}>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <h2 className="text-[16px] font-semibold">Rallied eng after roadmap cut</h2>
                  <span className="chip" style={{ color: 'var(--accent-1)' }}>sample</span>
                </div>
                <p className="body mb-3" style={{ color: 'var(--secondary)', fontSize: '15px' }}>S: roadmap cut 30% mid-quarter. T: re-prioritize without churn. A: ran impact/effort, cut 3 bets, kept activation. R: shipped on time, NPS +7.</p>
                <div className="flex gap-1.5 flex-wrap">
                  <span className="chip">influence</span><span className="chip">prioritization</span>
                </div>
                <p className="caption mt-3">Session: sample · <span style={{ color: 'var(--accent-2)' }}>View debrief</span></p>
              </article>
            </div>
            <p className="caption mt-3 text-center">Yours will be searchable, editable, and linked to the session that made them.</p>
          </div>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {filtered.map(st => (
            <article key={st.id} className="glass-card p-6">
              {editing === st.id ? (
                <>
                  <input value={editTitle} onChange={e => setEditTitle(e.target.value)} className="glass-input mb-3" />
                  <textarea value={editStar} onChange={e => setEditStar(e.target.value)} rows={5} className="glass-input mb-3" />
                  <input value={editTags} onChange={e => setEditTags(e.target.value)} placeholder="tags, comma separated" className="glass-input mb-3" />
                  <div className="flex gap-2">
                    <button onClick={saveEdit} className="btn-glow px-4 py-2 text-[14px]">Save</button>
                    <button onClick={() => setEditing(null)} className="btn-glass px-4 py-2 text-[14px]">Cancel</button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <h2 className="text-[18px] font-semibold">{st.title}</h2>
                    <div className="flex gap-1.5 items-center">
                      <button onClick={() => copyStory(st)} className="btn-glass px-3 py-1 text-[12px]" title="Copy title + story">Copy</button>
                      <button onClick={() => startEdit(st)} className="btn-glass px-3 py-1 text-[12px]">Edit</button>
                      {deleteConfirm === st.id ? (
                        <span className="flex items-center gap-1 glass-card px-2 py-1" style={{ borderColor: 'rgba(239,68,68,0.3)' }}>
                          <span className="text-[11px]" style={{ color: 'var(--red)' }}>Delete?</span>
                          <button onClick={() => { deleteStory(st.id); setDeleteConfirm(null)}} className="btn-glass px-2 py-0.5 text-[11px]" style={{ color: 'var(--red)' }}>Yes</button>
                          <button onClick={() => setDeleteConfirm(null)} className="btn-plain px-2 py-0.5 text-[11px]">Cancel</button>
                        </span>
                      ) : (
                        <button onClick={() => setDeleteConfirm(st.id)} className="btn-plain px-3 py-1 text-[12px]" style={{ color: 'var(--muted)' }} title="Delete — confirm required">Delete</button>
                      )}
                    </div>
                  </div>
                  <p className="body whitespace-pre-wrap mb-3" style={{ color: 'var(--secondary)' }}>{st.star}</p>
                  <div className="flex flex-wrap gap-1.5 mb-3">
                    {st.tags.map(t => <span key={t} className="chip">{t}</span>)}
                  </div>
                  <p className="caption">Session: <a href={`/prep/${st.sessionId}`} style={{ color: 'var(--accent-1)' }}>{st.sessionId.slice(0,8)}</a> · <a href={`/debrief/${st.sessionId}`} style={{ color: 'var(--accent-2)' }}>View debrief</a></p>
                </>
              )}
            </article>
          ))}
        </div>
      )}
    </main>
  )
}
