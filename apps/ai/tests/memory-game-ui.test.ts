import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')
const game = read('./src/components/MemoryGame.tsx')
const css = read('./src/index.css')

test('Memory game uses the polished two-sided card flip from the TRX game', () => {
  assert.ok(game.includes('memory-card-back'), 'renders a card back')
  assert.ok(game.includes('memory-card-front'), 'renders a card front')
  assert.ok(game.includes('matched') && game.includes('flipped'), 'applies flipped and matched states')
  assert.ok(css.includes('.memory-card'), 'defines the memory card styles')
  assert.ok(css.includes('.memory-card-back') && css.includes('.memory-card-front'), 'defines both card faces')
  assert.ok(css.includes('@keyframes matchPulse'), 'defines the matched-card pulse animation')
})

test('Memory game disables starting when the daily play budget is spent', () => {
  assert.match(game, /disabled=\{playsLeft === 0\}/, 'start/play-again buttons are disabled at zero plays')
  assert.ok(game.includes('Daily limit reached'), 'explains why the start action is unavailable')
})

test('Memory game does not release the board lock until the mismatch timeout clears the cards', () => {
  assert.match(game, /setTimeout\(\(\) => \{[\s\S]{0,220}setFlipped\(\[\]\)[\s\S]{0,220}setThinking\(false\)[\s\S]{0,40}\}, 800\)/, 'thinking clears inside the 800ms timeout')
})

test('Memory card accessible names reveal the actual glyph when matched or flipped', () => {
  assert.ok(game.includes('faces[i] ??'), 'aria label includes the revealed glyph')
})
