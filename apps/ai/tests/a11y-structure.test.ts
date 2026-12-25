import { test } from 'node:test'
import assert from 'node:assert/strict'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')

test('Landing does not nest a second main landmark or buttons inside links', () => {
  const landing = read('./src/pages/Landing.tsx')
  assert.ok(!landing.includes('<main'), 'Landing renders inside AppShell main, not its own main')
  assert.ok(!landing.includes('<button'), 'clickable cards do not contain nested buttons')
})

test('auth guards do not nest Button inside Link', () => {
  for (const path of [
    './src/pages/Chat.tsx',
    './src/pages/Dashboard.tsx',
    './src/pages/Earn.tsx',
  ]) {
    const src = read(path)
    assert.ok(!/<Link[^>]*>\s*<Button/.test(src), `${path} uses one interactive element per action`)
  }
})
