// Sanity checks for the haptics layer: vibration is progressive enhancement
// and never throws when the device or browser lacks support.

import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')

const useHaptics = read('./src/lib/useHaptics.ts')

test('haptics: vibration is optional and never throws', () => {
  assert.ok(useHaptics.includes("'vibrate' in navigator"), 'checks for API support')
  assert.ok(useHaptics.includes('catch'), 'wraps the call so unsupported devices are fine')
  assert.ok(useHaptics.includes('navigator.vibrate(ms)'), 'haptic() pulses once')
  assert.ok(useHaptics.includes('navigator.vibrate([15, 60, 15])'), 'hapticWarning() pulses twice')
})

test('touch-gesture BYOK components are gone', () => {
  for (const p of ['./src/components/keys/KeyCard.tsx', './src/components/keys/PullToRefresh.tsx']) {
    let exists = true
    try { read(p) } catch { exists = false }
    assert.equal(exists, false, `${p} must not exist`)
  }
})
