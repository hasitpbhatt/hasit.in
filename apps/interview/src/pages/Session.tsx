import { useEffect, useRef, useState, useCallback } from 'react'
import { useParams } from 'react-router-dom'
import { getSR, speak, stopSpeaking, ttsSupported, sttSupported } from '../../lib/speech'
import { organizeFallback, Round, Question } from '../../lib/questions'
import { IconMic, IconPause, IconPlay, IconReplay, IconSpeakerOff, IconSpeakerOn, IconArrowRight } from '../../components/Icons'
import Orb from '../../components/Orb'
import VoiceAnalyzer from '../../components/VoiceAnalyzer'
import { useAudioAnalyser } from '../../lib/audio'

export interface CheatsheetLLM { pitch: string; qa: { round?: string; question: string; bullets: string[] }[]; gaps: string[]; askThem: string[] }
interface SessionData { id: string; jd: string; role: string; createdAt: string; schema?: number; selectedRounds?: string[]; llm?: CheatsheetLLM; answers: { qid: string; question: string; answer: string; seconds: number; roundId?: string; roundName?: string }[] }

const ROUND_TIME = 240 // 4 minutes per round
const MIN_QUESTIONS = 3

function fmt(sec: number) { return `${Math.floor(sec / 60)}:${(sec % 60).toString().padStart(2, '0')}` }

async function fetchLlmRounds(jd: string, role: string, rounds: string[]): Promise<Round[] | null> {
  try {
    const res = await fetch('/api/llm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ task: 'questions', jd: jd.slice(0, 6000), role, rounds }), signal: AbortSignal.timeout(45000) })
    if (!res.ok) return null
    const data = await res.json()
    if (data?.ok && Array.isArray(data.rounds) && data.rounds.length) return data.rounds as Round[]
    return null
  } catch { return null }
}

async function fetchFollowUp(jd: string, roundName: string, question: string, answer: string, questionNum: number): Promise<Question | null> {
  try {
    const res = await fetch('/api/llm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ task: 'followUp', jd: jd.slice(0, 4000), roundName, question, answer, questionNum }), signal: AbortSignal.timeout(20000) })
    if (!res.ok) return null
    const data = await res.json()
    if (data?.ok && data.followUp?.text) return { id: `fu_${Date.now()}`, text: data.followUp.text, type: data.followUp.type || 'role' }
    return null
  } catch { return null }
}

async function fetchLlmCheatsheet(jd: string, role: string, qa: { round?: string; question: string; answer: string }[]): Promise<CheatsheetLLM | null> {
  try {
    const res = await fetch('/api/llm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ task: 'cheatsheet', jd: jd.slice(0, 4000), role, qa }), signal: AbortSignal.timeout(45000) })
    if (!res.ok) return null
    const data = await res.json()
    if (data?.ok && data.cheatsheet?.pitch) return data.cheatsheet as CheatsheetLLM
    return null
  } catch { return null }
}

export default function PrepDetail() {
  const { id = '' } = useParams<{ id: string }>()
  const [session, setSession] = useState<SessionData | null>(null)
  const [started, setStarted] = useState(false)
  const [tailoring, setTailoring] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [llmReady, setLlmReady] = useState(false)

  // Round / question state
  const [roundIdx, setRoundIdx] = useState(0)
  const [currentText, setCurrentText] = useState('')
  const [currentId, setCurrentId] = useState('')
  const [currentLink, setCurrentLink] = useState<string | undefined>()
  const [draftReady, setDraftReady] = useState(false)
  const [questionNum, setQuestionNum] = useState(0)
  const [roundQCount, setRoundQCount] = useState(0)

  // Timer
  const [roundSeconds, setRoundSeconds] = useState(0)
  const [totalSeconds, setTotalSeconds] = useState(0)

  // Answer
  const [answer, setAnswer] = useState('')
  const [answerSeconds, setAnswerSeconds] = useState(0)

  // Voice
  const [speaking, setSpeaking] = useState(false)
  const [listening, setListening] = useState(false)
  const [paused, setPaused] = useState(false)
  const [muted, setMuted] = useState(false)
  const [micBlocked, setMicBlocked] = useState(false)
  const [skipConfirm, setSkipConfirm] = useState(false)
  const [analyserData, setAnalyserData] = useState<Uint8Array<ArrayBufferLike> | null>(null)

  // Refs
  const roundsRef = useRef<Round[]>([])
  const sessionRef = useRef<SessionData | null>(null)
  const lastSavedQuestionRef = useRef('')
  const recRef = useRef<any>(null)
  const audio = useAudioAnalyser()
  const analyserNodeRef = useRef<AnalyserNode | null>(null)
  const freqDataRef = useRef<Uint8Array<ArrayBufferLike> | null>(null)
  const vizFrameRef = useRef<number>(0)
  const followUpPoolIdx = useRef(0)
  const generatingFollowUp = useRef(false)
  const lastSpokenRef = useRef('')

  // Derived
  const round = roundsRef.current[roundIdx]
  const roundTimeLeft = Math.max(0, ROUND_TIME - roundSeconds)
  const totalTimeLeft = Math.max(0, ROUND_TIME * roundsRef.current.length - totalSeconds)
  const canNextRound = roundQCount >= MIN_QUESTIONS && roundTimeLeft < ROUND_TIME - 10
  const isLastRound = roundIdx >= roundsRef.current.length - 1

  // ── Effects ──────────────────────────────────────────────

  // Load session
  useEffect(() => {
    const raw = localStorage.getItem('session:' + id)
    if (raw) { const data = JSON.parse(raw) as SessionData; setSession(data); sessionRef.current = data; roundsRef.current = organizeFallback(data.selectedRounds, undefined) }
    try {
      const draft = localStorage.getItem(`session:${id}:active-answer`)
      if (draft) {
        const saved = JSON.parse(draft) as { qid?: string; question?: string; answer?: string; seconds?: number }
        if (saved.qid) {
          const existing = ((raw ? JSON.parse(raw) : {}) as SessionData).answers?.find((item) => item.qid === saved.qid)
          // A transition may persist the preceding answer before React commits the
          // next question. In that case the active draft belongs to the old qid.
          if (existing) localStorage.removeItem(`session:${id}:active-answer`)
          else {
            setAnswer(saved.answer ?? '')
            setAnswerSeconds(saved.seconds ?? 0)
            setCurrentId(saved.qid)
            lastSavedQuestionRef.current = saved.qid
            if (saved.question) setCurrentText(saved.question)
          }
        } else {
          setAnswer(saved.answer ?? '')
          setAnswerSeconds(saved.seconds ?? 0)
        }
      }
    } catch { /* Ignore malformed draft; the saved session remains usable. */ }
    setDraftReady(true)
    setMuted(localStorage.getItem('voiceMuted') === '1')
    return () => { stopSpeaking(); stopSTT(); audio.stop() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  useEffect(() => {
    if (!currentId || !draftReady) return
    localStorage.setItem(`session:${id}:active-answer`, JSON.stringify({ qid: currentId, question: currentText, answer, seconds: answerSeconds }))
  }, [id, currentId, currentText, answer, answerSeconds, draftReady])

  // Timers
  useEffect(() => {
    if (!started || paused || finishing) return
    const t = setInterval(() => {
      setRoundSeconds((s) => s + 1)
      setTotalSeconds((s) => s + 1)
    }, 1000)
    return () => clearInterval(t)
  }, [started, paused, finishing])

  // Track elapsed time for this question, including speaking and listening time.
  useEffect(() => {
    if (!started || paused || finishing || !currentId) return
    const t = setInterval(() => setAnswerSeconds((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [started, paused, finishing, currentId])

  // Auto-advance round when time runs out
  useEffect(() => {
    if (roundTimeLeft <= 0 && started && !finishing && round) {
      if (isLastRound) { saveAndFinish() }
      else { advanceRound() }
    }
  }, [roundTimeLeft]) // eslint-disable-line react-hooks/exhaustive-deps

  // Speak whenever question changes (skip during LLM generation or if already spoken)
  useEffect(() => {
    if (!started || !currentText || generatingFollowUp.current || currentText === lastSpokenRef.current) return
    lastSpokenRef.current = currentText
    askQuestion()
  }, [currentText, started])

  // ── Audio ────────────────────────────────────────────────

  const updateAnalyserData = useCallback(() => {
    const a = analyserNodeRef.current
    const d = freqDataRef.current
    if (a && d) { a.getByteFrequencyData(d as Uint8Array<ArrayBuffer>); setAnalyserData(new Uint8Array(d as any)) }
    vizFrameRef.current = requestAnimationFrame(updateAnalyserData)
  }, [])

  function stopSTT() {
    const r = recRef.current; recRef.current = null
    if (r) { r.onend = null; try { r.stop() } catch {} }
    setListening(false)
    cancelAnimationFrame(vizFrameRef.current)
  }

  async function startSTT() {
    if (!sttSupported()) return false
    stopSTT()
    if (!analyserNodeRef.current) {
      const a = await audio.start()
      if (a) { analyserNodeRef.current = a; freqDataRef.current = new Uint8Array(a.frequencyBinCount) }
    }
    const SR = getSR(); const rec = new SR()
    rec.continuous = true; rec.interimResults = true; rec.lang = 'en-US'
    rec.onresult = (e: any) => { let t = ''; for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript; setAnswer(t.trim()) }
    rec.onerror = (e: any) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setMicBlocked(true) }
    rec.onend = () => { if (recRef.current === rec) try { rec.start() } catch {} }
    try { rec.start(); recRef.current = rec; setListening(true); vizFrameRef.current = requestAnimationFrame(updateAnalyserData); return true } catch { return false }
  }

  // ── Question flow ────────────────────────────────────────

  function askQuestion() {
    if (!currentText) return
    if (currentId !== lastSavedQuestionRef.current) {
      setAnswer('')
      setAnswerSeconds(0)
    }
    setMicBlocked(false); setSpeaking(false); setListening(false)
    if (muted || !ttsSupported()) { setTimeout(() => startSTT(), 300); return }
    let ttsStarted = false
    const watchdog = setTimeout(() => { if (!ttsStarted) { setSpeaking(false); startSTT() } }, 1600)
    try {
      speak(currentText, {
        onstart: () => { ttsStarted = true; clearTimeout(watchdog); setSpeaking(true) },
        onend: () => { clearTimeout(watchdog); setSpeaking(false); setTimeout(() => startSTT(), 800) },
      })
    } catch { clearTimeout(watchdog); startSTT() }
  }

  function setQuestion(text: string, id: string, link?: string) {
    const previousQuestionId = currentId
    if (currentId && currentText && currentId !== lastSavedQuestionRef.current) {
      const cur = sessionRef.current
      if (cur) {
        const record = { qid: currentId, question: currentText, answer, seconds: answerSeconds, roundId: round?.id, roundName: round?.name }
        const updated = { ...cur, answers: [...(cur.answers ?? []).filter((item) => item.qid !== currentId), record] }
        sessionRef.current = updated
        setSession(updated)
        localStorage.setItem('session:' + updated.id, JSON.stringify(updated))
        localStorage.removeItem(`session:${updated.id}:active-answer`)
        lastSavedQuestionRef.current = currentId
      }
    }
    if (previousQuestionId !== id) {
      setAnswer('')
      setAnswerSeconds(0)
      // Clear only the draft we just persisted. The next question's draft may
      // be a restored answer for a follow-up that the user has seen before.
      if (previousQuestionId) localStorage.removeItem(`session:${sessionRef.current?.id ?? id}:active-answer`)
    }
    setCurrentText(text); setCurrentId(id); setCurrentLink(link)
    setRoundQCount((c) => c + 1)
    setQuestionNum((n) => n + 1)
  }

  async function saveAnswerAndFollowUp(skip = false) {
    if (!sessionRef.current) return
    stopSpeaking(); stopSTT(); audio.stop(); analyserNodeRef.current = null

    // Save this answer
    const cur = sessionRef.current
    const record = { qid: currentId, question: currentText, answer: skip ? '' : answer, seconds: answerSeconds, roundId: round?.id, roundName: round?.name }
    const updated: SessionData = { ...cur, answers: [...(cur.answers ?? []).filter((a) => a.qid !== record.qid), record] }
    sessionRef.current = updated; setSession(updated)
    localStorage.setItem('session:' + updated.id, JSON.stringify(updated))
    localStorage.removeItem(`session:${updated.id}:active-answer`)
    lastSavedQuestionRef.current = currentId

    // Generate follow-up
    if (!generatingFollowUp.current) {
      generatingFollowUp.current = true
      const followUp = await fetchFollowUp(
        updated.jd || '', round?.name || '', currentText, skip ? '' : answer, questionNum
      )
      generatingFollowUp.current = false

      if (followUp) {
        setQuestion(followUp.text, followUp.id, followUp.link)
        return
      }

      // Fallback: use round's follow-up pool
      const pool = round?.followUps || []
      if (followUpPoolIdx.current < pool.length) {
        const fallbackText = pool[followUpPoolIdx.current]
        followUpPoolIdx.current++
        setQuestion(fallbackText, `fb_${round?.id}_${followUpPoolIdx.current}`)
        return
      }

      // No more follow-ups: if we have min questions, auto-advance or finish
      if (roundQCount >= MIN_QUESTIONS) {
        if (isLastRound) { saveAndFinish(); return }
        else { advanceRound(); return }
      }
    }
  }

  async function onStart() {
    if (!sessionRef.current) return
    setStarted(true); setTailoring(true)
    if (ttsSupported()) window.speechSynthesis.getVoices()
    const tailored = await Promise.race([
      fetchLlmRounds(sessionRef.current.jd || '', sessionRef.current.role || '', sessionRef.current.selectedRounds || ['all']),
      new Promise<null>((r) => setTimeout(() => r(null), 30000)),
    ])
    if (tailored?.length) {
      roundsRef.current = tailored
      setLlmReady(true)
      // Update roleFamily-based fallback for r3
      // The LLM response includes roleFamily but we don't store it yet; organizeFallback handles it
    }
    setTailoring(false)
    // Set first question
    const firstRound = roundsRef.current[0]
    if (firstRound?.questions[0]) {
      const q = firstRound.questions[0]
      setQuestion(q.text, q.id, q.link)
    }
  }

  function advanceRound() {
    stopSpeaking(); stopSTT(); audio.stop(); analyserNodeRef.current = null
    followUpPoolIdx.current = 0
    const nextIdx = roundIdx + 1
    if (nextIdx >= roundsRef.current.length) { saveAndFinish(); return }
    setRoundIdx(nextIdx)
    setRoundSeconds(0)
    setRoundQCount(0)
    const nextRound = roundsRef.current[nextIdx]
    if (nextRound?.questions[0]) {
      const q = nextRound.questions[0]
      setQuestion(q.text, q.id, q.link)
    }
  }

  async function saveAndFinish() {
    if (!sessionRef.current) return
    stopSpeaking(); stopSTT(); audio.stop(); analyserNodeRef.current = null
    setFinishing(true)
    const cur = sessionRef.current
    if (currentId && currentText && currentId !== lastSavedQuestionRef.current) {
      const record = { qid: currentId, question: currentText, answer, seconds: answerSeconds, roundId: round?.id, roundName: round?.name }
      cur.answers = [...(cur.answers ?? []).filter((item) => item.qid !== currentId), record]
      sessionRef.current = cur
      lastSavedQuestionRef.current = currentId
    }
    localStorage.removeItem(`session:${id}:active-answer`)
    localStorage.setItem('session:' + cur.id, JSON.stringify(cur))
    const llm = await fetchLlmCheatsheet(cur.jd || '', cur.role || '', cur.answers.map((a) => ({ round: a.roundName, question: a.question, answer: a.answer })))
    localStorage.setItem('session:' + cur.id, JSON.stringify(llm ? { ...cur, llm } : cur))
    window.location.href = `/cheatsheet/${cur.id}`
  }

  function toggleMute() { const next = !muted; setMuted(next); localStorage.setItem('voiceMuted', next ? '1' : '0'); if (next) stopSpeaking() }
  function replayQuestion() { if (currentText) { stopSTT(); askQuestion() } }
  function toggleListening() {
    if (listening) {
      stopSTT()
      return
    }
    void startSTT()
  }
  function togglePause() { if (paused) { setPaused(false); if (!listening && !speaking) startSTT() } else { setPaused(true); stopSpeaking(); stopSTT() } }

  const words = answer.trim() ? answer.trim().split(/\s+/).length : 0
  const hint = words > 30 && !/\d/.test(answer) ? 'add a metric' : ''

  // ── Loading / not found ──────────────────────────────────

  if (!session) return (
    <main className="max-w-2xl mx-auto px-5 py-16 rise">
      <div className="glass-card p-8"><p className="body">Session not found.</p>
        <a href="/prep" className="btn-glow inline-block px-6 py-2.5 font-medium mt-4 text-[15px]">Start a new prep</a></div>
    </main>
  )

  // ── Render ───────────────────────────────────────────────

  return (
    <main className="min-h-screen">
      {/* Frosted header — Norman: signifiers + correct mapping */}
      <header className="glass sticky top-0 z-20 px-5 py-3" style={{ borderRadius: 0, borderTop: 'none', borderLeft: 'none', borderRight: 'none' }}>
        <div className="max-w-[1200px] mx-auto flex items-center gap-2 sm:gap-3">
          <span className="text-[14px] sm:text-[15px] font-medium tabular-nums whitespace-nowrap" aria-label={`Round ${roundIdx + 1} of ${roundsRef.current.length}`}>
            <span className="hidden sm:inline">Round {roundIdx + 1} of {roundsRef.current.length}</span>
            <span className="sm:hidden">R{roundIdx + 1}/{roundsRef.current.length}</span>
          </span>
          <div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,0.06)' }} role="progressbar" aria-valuenow={Math.round((roundSeconds / ROUND_TIME) * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Time left in this round" title={`${fmt(roundTimeLeft)} left in this round · ${fmt(totalTimeLeft)} total`}>
            <div className="h-full rounded-full" style={{
              width: `${Math.min(100, (roundSeconds / ROUND_TIME) * 100)}%`,
              background: roundTimeLeft < 60 ? 'var(--red)' : 'var(--gradient)', transition: 'width 1s linear, background 300ms ease'
            }} />
          </div>
          <span className="text-[14px] sm:text-[15px] tabular-nums min-w-[44px] text-right" style={{ color: roundTimeLeft < 60 ? 'var(--red)' : 'var(--muted)' }} title={roundTimeLeft < 60 ? 'Less than a minute left in this round' : 'Time left in this round'}>
            {fmt(roundTimeLeft)}<span className="hidden sm:inline text-[11px] font-medium"> left</span>{roundTimeLeft < 60 && <span className="sm:hidden text-[11px] font-medium"> left</span>}
          </span>
          <span className="hidden sm:inline text-[13px] tabular-nums" style={{ color: 'var(--muted)' }} title={`${fmt(totalTimeLeft)} total remaining`}>
            · {fmt(totalTimeLeft)} total
          </span>
          <span className="text-[12px] sm:text-[13px] tabular-nums px-2 py-0.5 rounded-full" style={{ background: 'rgba(255,255,255,0.06)', color: 'var(--secondary)' }} title={`You’ve answered ${roundQCount} in this round — minimum ${MIN_QUESTIONS} to move on`}>
            {roundQCount} answered
          </span>
          <div className="h-6 w-px mx-1 hidden sm:block" style={{ background: 'var(--border)' }} />
          <button onClick={replayQuestion} disabled={!started || !currentText} className="btn-icon" aria-label="Replay question" title="Replay question — hear it again"><IconReplay /></button>
          <button onClick={toggleMute} className="btn-icon" aria-label={muted ? 'Unmute voice' : 'Mute voice'} title={muted ? 'Voice muted — click to unmute' : 'Mute voice — text stays visible'}>{muted ? <IconSpeakerOff /> : <IconSpeakerOn />}</button>
          <button onClick={togglePause} disabled={!started || !currentText} className={`btn-icon ${paused ? 'is-on' : ''}`} aria-label={paused ? 'Resume' : 'Pause interview'} title={paused ? 'Resume — timers and mic restart' : 'Pause — saves timers, stops mic'}>{paused ? <IconPlay /> : <IconPause />}</button>
          <button onClick={toggleListening} disabled={!started || !currentText || paused} className={`btn-icon${listening ? ' is-on' : ''}`} aria-label={listening ? 'Stop listening' : 'Start listening'} title={listening ? 'Listening — speak, transcript edits live' : 'Start mic — or just type'}><IconMic /></button>
        </div>
        {(speaking || listening || paused) && started && (
          <div className="max-w-[1200px] mx-auto mt-2 flex items-center gap-2 text-[12px]" style={{ color: 'var(--muted)' }}>
            {paused && <span style={{ color: 'var(--amber)' }}>Paused · timers stopped</span>}
            {!paused && speaking && <span className="flex items-center gap-1.5"><span className="dot-listening" style={{ width: 6, height: 6 }} /> Speaking — mic will start after</span>}
            {!paused && listening && !speaking && <span style={{ color: 'var(--accent-1)' }} className="flex items-center gap-1.5"><span className="dot-listening" style={{ width: 6, height: 6 }} /> Listening — edit transcript anytime</span>}
            {!paused && !speaking && !listening && !muted && <span>Voice garnish — text is ground truth · <button onClick={() => startSTT()} className="underline">Start mic</button> or type</span>}
          </div>
        )}
      </header>

      {!started ? (
        /* ── Unlock screen ──────────────────────── */
        <div className="flex flex-col items-center justify-center text-center rise px-5" style={{ minHeight: 'calc(100vh - 62px)' }}>
          <Orb state="idle" />
          <h1 className="display-md mt-8 mb-3">Ready?</h1>
          <p className="body" style={{ color: 'var(--secondary)' }}>
            {session.role || 'Practice session'} · {roundsRef.current.length} rounds · {fmt(ROUND_TIME)} each
          </p>
          <p className="caption mb-2 max-w-[440px]">
            Each round: I ask, you answer, I probe deeper. Minimum {MIN_QUESTIONS} questions per round. Keep going until time runs out.
          </p>
          <p className="caption mb-10 max-w-[440px]" style={{ color: 'var(--amber)' }}>
            Text is ground truth — voice is garnish. This click unlocks audio, but typing works perfectly.
          </p>
          <button onClick={onStart} disabled={finishing} className="btn-glow w-full max-w-[420px] py-4 text-[18px] font-semibold inline-flex items-center justify-center gap-2.5" aria-label="Start interview — unlocks audio">
            <IconPlay size={18} /> Start Interview
          </button>
          <p className="caption mt-3">Unlocks mic + voice · chat stays open even if voice is blocked</p>
        </div>
      ) : (
        /* ── Two-pane studio ────────────────────── */
        <div className="max-w-[1200px] mx-auto px-5 py-8 rise">
          {tailoring && (
            <p className="flex items-center gap-2.5 mb-6 text-[15px]" style={{ color: 'var(--amber)' }}>
              <span className="dot-listening" /> Tailoring your interview loop from the job description...
            </p>
          )}

          <div className="flex flex-col lg:flex-row gap-6">
            {/* Left: Interviewer panel */}
            <div className="lg:flex-1 lg:max-w-[540px] flex flex-col items-center lg:items-start">
              {!tailoring && llmReady && (
                <p className="caption mb-4">Questions tailored to this JD</p>
              )}
              {round && (
                <>
                  <p className="text-[13px] font-semibold uppercase tracking-wider mb-4" style={{ color: 'var(--accent-2)' }}>
                    Round {roundIdx + 1} of {roundsRef.current.length} · {round.name}
                  </p>
                  <div className="flex flex-col items-center lg:items-start mb-8">
                    <Orb state={speaking ? 'speaking' : listening ? 'listening' : 'idle'} analyserData={analyserData} />
                  </div>
                  <div className="glass-card p-7 w-full">
                    <h2 className="q-display mb-4">{currentText}</h2>
                    {currentLink && (
                      <a href={currentLink} target="_blank" rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-[14px] mb-3 px-3 py-1.5 rounded-lg"
                        style={{ background: 'rgba(99,102,241,0.12)', color: 'var(--accent-1)' }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
                        Practice on LeetCode
                      </a>
                    )}
                    {speaking && (
                      <div className="flex items-end h-5">
                        {[0,1,2,3,4].map((i) => <span key={i} className="wave-bar" style={{ animationDelay: `${i * 0.12}s` }} />)}
                      </div>
                    )}
                    {listening && !speaking && (
                      <p className="flex items-center gap-2 text-[15px]" style={{ color: 'var(--accent-1)' }}>
                        <span className="dot-listening" /> Listening...
                      </p>
                    )}
                  </div>
                  {listening && (
                    <div className="w-full mt-4 glass-card p-3 px-4">
                      <VoiceAnalyzer analyser={analyserNodeRef.current} active={listening} />
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Right: Answer panel — Norman: text is ground truth, single primary affordance */}
            <div className="lg:flex-1 lg:max-w-[540px] lg:sticky lg:top-[72px] lg:self-start">
              {micBlocked && (
                <p className="glass-card p-4 text-[15px] mb-4 flex items-center justify-between gap-3" style={{ color: 'var(--amber)' }}>
                  <span>Mic blocked — typing works perfectly.</span> <button className="underline shrink-0" onClick={() => startSTT()}>Retry</button>
                </p>
              )}
              {muted && !micBlocked && started && !tailoring && (
                <p className="caption mb-3 px-1" style={{ color: 'var(--muted)' }}>Voice muted — question stays visible. Type your answer below.</p>
              )}

              <label className="field-label" htmlFor="answer">
                Your answer <span style={{ fontWeight: 400, color: 'var(--secondary)' }}>· live transcript, edit anything — text is saved</span>
              </label>
              <textarea id="answer" value={answer} onChange={(e) => setAnswer(e.target.value)} rows={9}
                disabled={finishing || tailoring} className="glass-input w-full resize-y"
                placeholder="Speak or type your answer — editing is always allowed..." aria-label="Your answer — speak or type, edits save" />

              <div className="flex items-center gap-3 mt-3 flex-wrap">
                <span className="caption tabular-nums px-2 py-1 rounded-full" style={{ background: 'rgba(255,255,255,0.06)' }}>{fmt(answerSeconds)} · {words} words</span>
                {hint && <span className="text-[13px] px-2 py-1 rounded-full" style={{ color: 'var(--amber)', background: 'rgba(251,191,36,0.1)' }}>💡 {hint}</span>}
                {!hint && words > 0 && words < 20 && <span className="text-[13px]" style={{ color: 'var(--muted)' }}>tip: add one concrete example</span>}
              </div>

              {finishing ? (
                <div className="glass-card p-7 mt-6 text-center">
                  <p className="body font-medium" style={{ color: 'var(--accent-1)' }}>Tailoring your cheatsheet... this takes a few seconds</p>
                  <p className="caption mt-2">Your answers are saved · building PDF from this session</p>
                </div>
              ) : (
                <div className="mt-6 space-y-3">
                  <button onClick={() => { setSkipConfirm(false); saveAnswerAndFollowUp(false) }} disabled={!currentText || tailoring} className="btn-glow w-full py-3.5 text-[17px] font-semibold inline-flex items-center justify-center gap-2" aria-label="Save answer and get follow-up">
                    Save & Next <span className="text-[12px] opacity-70 font-normal">— probes deeper from your answer</span>
                  </button>
                  <p className="caption text-center">Follow-up is tailored to what you just wrote</p>

                  {(canNextRound || (isLastRound && roundQCount >= MIN_QUESTIONS)) && (
                    <>
                      <div className="h-px" style={{ background: 'var(--border)' }} />
                      <div className="flex items-center gap-3 flex-wrap">
                        {!isLastRound && canNextRound && (
                          <>
                            <span className="caption hidden sm:inline" style={{ color: 'var(--accent-2)' }}>✓ Round complete — {roundQCount} answered (min {MIN_QUESTIONS})</span>
                            <button onClick={advanceRound} className="btn-glass px-5 py-2.5 text-[14px] font-medium inline-flex items-center gap-1.5 ml-auto" title="Move to next round — current round time stays">
                              Next Round <IconArrowRight size={14} />
                            </button>
                          </>
                        )}
                        {isLastRound && roundQCount >= MIN_QUESTIONS && (
                          <button onClick={saveAndFinish} className="btn-glass px-6 py-2.5 text-[15px] font-medium ml-auto" title="All rounds done — build your cheatsheet">Finish & build cheatsheet</button>
                        )}
                        <div className="ml-auto flex items-center">
                          {skipConfirm ? (
                            <div className="flex items-center gap-2 glass-card px-3 py-2">
                              <span className="text-[13px]" style={{ color: 'var(--amber)' }}>Skip without saving?</span>
                              <button onClick={() => { setSkipConfirm(false); saveAnswerAndFollowUp(true)}} className="btn-glass px-3 py-1.5 text-[12px]">Yes, skip</button>
                              <button onClick={() => setSkipConfirm(false)} className="btn-plain px-3 py-1.5 text-[12px]">Cancel</button>
                            </div>
                          ) : (
                            <button onClick={() => setSkipConfirm(true)} disabled={!currentText || tailoring} className="btn-plain px-4 py-2 text-[14px]" title="Skip — no answer saved, counts as a question">Skip</button>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                  {!canNextRound && !isLastRound && (
                    <div className="flex justify-end">
                      {skipConfirm ? (
                        <div className="flex items-center gap-2 glass-card px-3 py-2">
                          <span className="text-[13px]" style={{ color: 'var(--amber)' }}>Skip without saving?</span>
                          <button onClick={() => { setSkipConfirm(false); saveAnswerAndFollowUp(true)}} className="btn-glass px-3 py-1.5 text-[12px]">Yes, skip</button>
                          <button onClick={() => setSkipConfirm(false)} className="btn-plain px-3 py-1.5 text-[12px]">Cancel</button>
                        </div>
                      ) : (
                        <button onClick={() => setSkipConfirm(true)} disabled={!currentText || tailoring} className="btn-plain px-4 py-2 text-[14px]">Skip</button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
