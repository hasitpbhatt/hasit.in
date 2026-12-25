import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../lib/api'
import { Button, Card, CardHeader } from '../components/ui'
import { useAuth } from '../lib/useAuth'

type Phase =
  | { name: 'idle' }
  | { name: 'playing'; roundId: string }
  | { name: 'done'; text: string; kind: 'ok' | 'err' }

const PAIRS = 6
const CARDS = PAIRS * 2
const MAX_MOVES = 30
/** Face-down back, identical for every card so the board leaks nothing. */
const CARD_BACK = '✦'

// Memory match: 6 pairs, server-dealt. The board layout never reaches the
// client — each flip asks the server for that one card's face, so peeking
// the response payload tells you nothing about the rest of the board.
// Reward keyed off pair-attempts: <=8 pays 12k, <=12 pays 8k, a clear pays 4k.
export default function MemoryGame() {
  const [playsLeft, setPlaysLeft] = useState<number | null>(null)
  const [roundId, setRoundId] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>({ name: 'idle' })
  const [faces, setFaces] = useState<(string | null)[]>(Array<string | null>(CARDS).fill(null))
  const [flipped, setFlipped] = useState<number[]>([])
  const [matched, setMatched] = useState<number[]>([])
  const [moves, setMoves] = useState(0)
  const [thinking, setThinking] = useState(false)
  const busy = useRef(false)
  const { refresh } = useAuth()

  const load = useCallback(async () => {
    try {
      const s = await api.get<{ games: Record<string, { plays_left: number }> }>('/games/status')
      setPlaysLeft(s.games.memory.plays_left)
    } catch {
      // leave unknown
    }
  }, [])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- memory-game status load on mount
    void load()
  }, [load])

  async function start() {
    if (playsLeft === 0) return
    busy.current = false
    setFaces(Array<string | null>(CARDS).fill(null))
    setFlipped([])
    setMatched([])
    setMoves(0)
    setThinking(false)
    try {
      const data = await api.post<{ round_id: string; pairs: number }>('/games/memory/start')
      setRoundId(data.round_id)
      setPhase({ name: 'playing', roundId: data.round_id })
    } catch (err) {
      setPhase({ name: 'done', kind: 'err', text: err instanceof ApiError ? err.message : 'Could not deal a board.' })
    }
  }

  async function flip(index: number): Promise<string | null> {
    if (!roundId) return null
    try {
      const data = await api.post<{ glyph: string }>('/games/memory/flip', { round_id: roundId, index })
      setFaces((prev) => prev.map((f, i) => (i === index ? data.glyph : f)))
      return data.glyph
    } catch (err) {
      setPhase({ name: 'done', kind: 'err', text: err instanceof ApiError ? err.message : 'Flip failed.' })
      return null
    }
  }

  const onCard = async (index: number) => {
    if (!roundId || thinking || matched.includes(index) || flipped.includes(index)) return

    if (flipped.length === 0) {
      // First flip: reveal this card alone.
      setThinking(true)
      setFlipped([index])
      await flip(index)
      setThinking(false)
      return
    }

    // Second flip: reveal, then compare against the first.
    const first = flipped[0]
    setThinking(true)
    const glyph = await flip(index)
    const firstGlyph = faces[first]
    const nextMoves = moves + 1

    if (glyph != null && firstGlyph != null && glyph === firstGlyph) {
      // Pair landed.
      setMatched((m) => [...m, first, index])
      setFlipped([])
      setMoves(nextMoves)
      setThinking(false)
      if (matched.length + 2 === CARDS && nextMoves <= MAX_MOVES) {
        // Final pair — claim after a beat so the player sees the board.
        setTimeout(() => void claimWithMoves(nextMoves), 400)
        return
      }
    } else {
      // Miss: count the attempt, hide both after a beat so the player sees the mismatch.
      setMoves(nextMoves)
      if (nextMoves >= MAX_MOVES) {
        setThinking(false)
        setPhase({ name: 'done', kind: 'err', text: `Attempt limit reached at ${nextMoves} pair-attempts — deal a fresh board to try again.` })
        setRoundId(null)
        return
      }
      // Keep the board locked until the mismatch timeout hides both cards.
      setTimeout(() => {
        setFlipped([])
        setFaces((f) => f.map((v, i) => (i === first || i === index ? null : v)))
        setThinking(false)
      }, 800)
    }
  }

  const claimWithMoves = async (finalMoves: number) => {
    if (!roundId || busy.current) return
    busy.current = true
    try {
      const data = await api.post<{ reward: number; balance: number }>('/games/memory/claim', {
        round_id: roundId,
      })
      setPhase({
        name: 'done',
        kind: 'ok',
        text: `Board cleared in ${finalMoves} moves — +${data.reward.toLocaleString('en-US')} cr. Balance ${data.balance.toLocaleString('en-US')} cr.`,
      })
      window.dispatchEvent(new CustomEvent('earn-reward', { detail: { kind: 'game' } }))
      await refresh()
    } catch (err) {
      setPhase({ name: 'done', kind: 'err', text: err instanceof ApiError ? err.message : 'Claim failed.' })
    } finally {
      setRoundId(null)
      await load()
    }
  }

  return (
    <Card>
      <CardHeader
        title="Memory match"
        action={
          <span className="num text-xs text-muted" role="status">
            {playsLeft === null ? '…' : `${playsLeft}/2 paid plays left today`}
          </span>
        }
      />
      <div className="flex flex-col gap-3 p-4">
        <p className="text-sm text-muted">
          Six pairs, dealt fresh. Fewest pair-attempts pays best: 8 or fewer pays 12,000 cr, 12 or fewer
          pays 8,000 cr, any clear pays 4,000 cr. A perfect board is 6.
        </p>
        {phase.name === 'idle' && (
          <Button
            onClick={() => void start()}
            disabled={playsLeft === 0}
            className="w-full sm:w-auto sm:self-start"
          >
            {playsLeft === 0 ? 'Daily limit reached' : 'Deal a board'}
          </Button>
        )}
        {phase.name === 'playing' && (
          <>
            <div className="mx-auto grid w-full max-w-md grid-cols-4 gap-2 self-center sm:gap-3" role="group" aria-label="Memory board">
              {Array.from({ length: CARDS }, (_, i) => i).map((i) => {
                const shown = faces[i] ?? null
                const revealed = matched.includes(i) || flipped.includes(i)
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => void onCard(i)}
                    disabled={thinking || matched.includes(i)}
                    aria-label={revealed ? `Card ${i + 1}: ${shown ?? 'revealed'}` : `Card ${i + 1}: hidden`}
                    className={`memory-card ${matched.includes(i) ? 'matched' : flipped.includes(i) ? 'flipped' : ''}`}
                  >
                    <span className="memory-card-back" aria-hidden="true">{CARD_BACK}</span>
                    <span className="memory-card-front num" aria-hidden="true">{shown ?? ''}</span>
                  </button>
                )
              })}
            </div>
            <p className="num text-center text-xs text-muted" role="status">
              pair-attempts {moves} · {matched.length}/{CARDS} cards matched
              {moves >= MAX_MOVES ? ' — attempt limit reached, start a fresh board' : ''}
            </p>
          </>
        )}
        {phase.name === 'done' && (
          <div className="flex flex-col items-start gap-2">
            <p role="status" className={`text-sm ${phase.kind === 'ok' ? 'text-gain' : 'text-loss'}`}>
              {phase.text}
            </p>
            <Button variant="secondary" disabled={playsLeft === 0} onClick={() => void start()}>
              {playsLeft === 0 ? 'Daily limit reached' : 'Play again'}
            </Button>
          </div>
        )}
      </div>
    </Card>
  )
}
