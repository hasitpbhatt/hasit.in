import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { getDebrief } from '../../lib/sessions'

interface CheatsheetLLM { pitch: string; qa: { round?: string; question: string; bullets: string[] }[]; gaps: string[]; askThem: string[] }
interface SessionData { id: string; jd: string; role: string; createdAt: string; schema?: number; llm?: CheatsheetLLM; answers: { qid: string; question: string; answer: string; seconds: number; roundName?: string }[] }

export default function CheatsheetPage() {
  const { id = '' } = useParams<{ id: string }>()
  const [session, setSession] = useState<SessionData | null>(null)
  const [copied, setCopied] = useState(false)
  const [debrief, setDebrief] = useState<any>(null)

  useEffect(() => {
    const raw = localStorage.getItem('session:' + id)
    if (raw) setSession(JSON.parse(raw))
    setDebrief(getDebrief(id))
  }, [id])

  function buildMarkdown(s: SessionData): string {
    const L: string[] = [`# Cheatsheet \u2014 ${s.role || 'Practice'}`, `${new Date(s.createdAt).toLocaleDateString()}`, '', '## Pitch (30 sec)']
    L.push(s.llm?.pitch || s.answers.find((a) => a.qid === 'r1_q1')?.answer || '_\u2014_', '')
    if (s.llm) { let lr = ''; for (const i of s.llm.qa) { if (i.round && i.round !== lr) { lr = i.round; L.push(`## ${i.round}`) } L.push(`**${i.question}**`, ...i.bullets.map((b) => `- ${b}`), '') } L.push('## Gaps', ...s.llm.gaps.map((g) => `- ${g}`), '', '## Ask them', ...s.llm.askThem.map((g) => `- ${g}`)) }
    else { let lr = ''; for (const a of s.answers.filter((x) => x.qid !== 'r1_q1')) { if (a.roundName && a.roundName !== lr) { lr = a.roundName; L.push(`## ${a.roundName}`) } L.push(`**${a.question}**`, a.answer || '\u2014 gap \u2014', '') } }
    return L.join('\n')
  }

  async function copyMd() { if (!session) return; await navigator.clipboard.writeText(buildMarkdown(session)); setCopied(true); setTimeout(() => setCopied(false), 1500) }

  if (!session) return (<main className="max-w-3xl mx-auto px-5 py-16 rise"><div className="glass-card p-8"><p className="body">Session not found.</p><a href="/prep" className="btn-glow inline-block px-6 py-2.5 font-medium mt-4 text-[15px]">Start a new prep</a></div></main>)

  const llm = session.llm

  return (
    <main className="max-w-[840px] mx-auto px-5 py-8">
      {/* Single sticky bar — Norman: mapping left=continue flow, right=export, reduces gulf */}
      <div className="glass sticky top-0 z-10 -mx-5 px-5 py-3 mb-5 no-print" style={{ borderRadius: 0, borderLeft: 'none', borderRight: 'none', borderTop: 'none' }}>
        <div className="max-w-[840px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2 items-center">
            <a href={`/debrief/${session!.id}`} className="btn-glass px-5 py-2 text-[15px] inline-flex items-center gap-2" title={debrief ? 'Reflection + scores + stories' : 'Reflect on this session first'}>
              {debrief ? 'View debrief' : 'Debrief this session'}
            </a>
            <a href="/prep" className="btn-plain text-[13px] hidden sm:inline" style={{ color: 'var(--muted)' }}>New prep</a>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <span className="caption hidden lg:inline mr-1">A4 preview below · print-ready</span>
            <button onClick={() => window.print()} className="btn-glow px-5 py-2 text-[15px] font-medium inline-flex items-center gap-2" title="Open the print dialog — choose Save as PDF for an A4 copy"><DownloadIcon /> PDF</button>
            <button onClick={copyMd} className="btn-glass px-4 py-2 text-[15px] inline-flex items-center gap-2" title="Copy as Markdown for notes"><CopyIcon /> {copied ? 'Copied ✓' : 'Copy MD'}</button>
            <button onClick={() => window.print()} className="btn-glass px-4 py-2 text-[15px] inline-flex items-center gap-2" title="Print this cheatsheet"><PrinterIcon /> Print</button>
          </div>
        </div>
      </div>

      {llm && <p className="caption text-right mb-2 no-print"><span className="w-2 h-2 rounded-full inline-block mr-1.5" style={{ background: 'var(--accent-2)' }} />Tailored by AI from your answers · no scores, just bullets</p>}

      {debrief && (
        <div className="glass-card p-6 mb-6 no-print">
          <h2 className="text-[13px] font-semibold uppercase tracking-wider mb-3" style={{ color: 'var(--accent-2)' }}>Your debrief</h2>
          {debrief.asked && <p className="body mb-2"><span className="text-[14px] font-medium">Asked: </span>{debrief.asked}</p>}
          {debrief.stumped && <p className="body mb-2"><span className="text-[14px] font-medium">Stumped: </span>{debrief.stumped}</p>}
          {debrief.change && <p className="body mb-2"><span className="text-[14px] font-medium">Change: </span>{debrief.change}</p>}
          {debrief.hardestRound && <p className="body"><span className="text-[14px] font-medium">Hardest round: </span>{debrief.hardestRound}</p>}
        </div>
      )}

      <div className="sheet glass-card p-10 md:p-14 rise" style={{ maxWidth: '794px', margin: '0 auto', minHeight: '80vh' }}>
        <h1 className="display-md mb-1">{session.role || 'Practice session'}</h1>
        <p className="caption mb-10">{new Date(session.createdAt).toLocaleDateString()}</p>

        <h2 className="text-[13px] font-semibold uppercase tracking-wider mb-3" style={{ color: 'var(--accent-2)' }}>Pitch \u00b7 30 sec</h2>
        <p className="body mb-10 whitespace-pre-wrap">{llm?.pitch || session.answers.find((a) => a.qid === 'r1_q1')?.answer || '\u2014 finish the pitch question \u2014'}</p>

        {llm ? llm.qa.map((item, i) => {
          const showH = item.round && (i === 0 || llm.qa[i-1].round !== item.round)
          return <div key={i}>{showH && <h2 className="text-[13px] font-semibold uppercase tracking-wider mb-2 mt-9" style={{ color: 'var(--accent-2)' }}>{item.round}</h2>}<div className="mb-5"><p className="font-semibold text-[17px] mb-1">{item.question}</p><ul className="list-disc pl-5 space-y-1">{item.bullets.map((b, j) => <li key={j} className="body" style={{ color: 'var(--secondary)' }}>{b}</li>)}</ul></div></div>
        }) : (() => { const rest = session.answers.filter((a) => a.qid !== 'r1_q1'); let lr = ''; return rest.map((a) => { const h = a.roundName && a.roundName !== lr ? ((lr = a.roundName!), a.roundName) : null; return <div key={a.qid}>{h && <h2 className="text-[13px] font-semibold uppercase tracking-wider mb-2 mt-9" style={{ color: 'var(--accent-2)' }}>{h}</h2>}<div className="mb-5"><p className="font-semibold text-[17px] mb-1">{a.question}</p><p className="whitespace-pre-wrap body" style={{ color: a.answer ? 'var(--secondary)' : 'var(--red)' }}>{a.answer || '\u2014 gap \u2014'}</p></div></div> }) })()}

        {llm && <><h2 className="text-[13px] font-semibold uppercase tracking-wider mb-2 mt-9" style={{ color: 'var(--accent-2)' }}>Gaps to patch</h2><ul className="list-disc pl-5 space-y-1">{llm.gaps.map((g, i) => <li key={i} className="body" style={{ color: 'var(--secondary)' }}>{g}</li>)}</ul><h2 className="text-[13px] font-semibold uppercase tracking-wider mb-2 mt-9" style={{ color: 'var(--accent-2)' }}>Ask them</h2><ul className="list-disc pl-5 space-y-1">{llm.askThem.map((g, i) => <li key={i} className="body" style={{ color: 'var(--secondary)' }}>{g}</li>)}</ul></>}
      </div>
    </main>
  )
}


function IconBase({ children }: { children: React.ReactNode }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  )
}

function DownloadIcon() {
  return (
    <IconBase>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </IconBase>
  )
}

function CopyIcon() {
  return (
    <IconBase>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </IconBase>
  )
}

function PrinterIcon() {
  return (
    <IconBase>
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </IconBase>
  )
}
