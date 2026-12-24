// Mobile chat behavior plus lightweight wiring guards. The breakpoint and
// keyboard decisions are tested directly through the pure helper module; the
// remaining source checks only ensure Chat/AppShell keep using that wiring.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chatComposerPlaceholder,
  composerMaxHeight,
  isMobileChatViewport,
  shouldSubmitOnEnter,
} from '../src/lib/chat-mobile'

const read = (p: string) => require('fs').readFileSync(p, 'utf8')

const chat = read('./src/pages/Chat.tsx')
const shell = read('./src/components/AppShell.tsx')
const menu = read('./src/components/nav/MobileMenu.tsx')

test('composer growth cap is 160px on phones and 200px from 640px up', () => {
  assert.equal(composerMaxHeight(320), 160)
  assert.equal(composerMaxHeight(639), 160)
  assert.equal(composerMaxHeight(640), 200)
  assert.equal(composerMaxHeight(1024), 200)
})

test('Enter submits only on desktop without Shift', () => {
  assert.equal(shouldSubmitOnEnter(390, false), false)
  assert.equal(shouldSubmitOnEnter(767, false), false)
  assert.equal(shouldSubmitOnEnter(768, false), true)
  assert.equal(shouldSubmitOnEnter(1024, true), false)
  assert.equal(isMobileChatViewport(390), true)
  assert.equal(isMobileChatViewport(768), false)
})

test('composer placeholder stays short on narrow phones', () => {
  assert.equal(chatComposerPlaceholder(true), 'Message or attach an image…')
  assert.equal(chatComposerPlaceholder(false), 'Message…')
})

test('chat wiring uses the mobile composer helpers and flexible viewport layout', () => {
  assert.ok(chat.includes('composerMaxHeight(window.innerWidth)'), 'autosize uses the tested height decision')
  assert.ok(chat.includes('shouldSubmitOnEnter(window.innerWidth, e.shiftKey)'), 'Enter uses the tested viewport decision')
  assert.ok(chat.includes('chatComposerPlaceholder(modelHasVision)'), 'placeholder uses the tested helper')
  assert.ok(!chat.includes('h-[calc(100vh'), 'chat no longer mixes 100vh with shell padding')
  assert.ok(chat.includes('flex min-h-0 flex-1 flex-col'), 'chat is a flexible, shrinkable column')
  assert.ok(shell.includes("height: 'var(--chat-viewport-height, 100dvh)'"), 'shell tracks the visible viewport')
  assert.ok(shell.includes('window.visualViewport'), 'visual viewport keeps the composer above the keyboard')
})

test('chat keeps mobile page padding for loading and signed-out states', () => {
  assert.ok(chat.includes('px-4 py-12 text-center text-sm text-muted md:px-0'), 'loading state is padded')
  assert.ok(chat.includes('<div className="px-4 py-6 md:p-0">'), 'signed-out card is inset on phones')
})

test('mobile chat omits the header ad and bottom nav while chatting', () => {
  assert.ok(chat.includes('hidden px-4 py-2 lg:block'), 'ad slot is desktop-only')
  assert.ok(!chat.includes('w-full lg:hidden'), 'mobile header ad is removed')
  assert.ok(shell.includes('{!isChat && <MobileBottomNav />}'), 'bottom nav is omitted while chatting')
})

test('mobile drawer traps focus, locks scrolling, and returns focus to the trigger', () => {
  assert.ok(menu.includes('returnFocusRef'), 'drawer receives the trigger ref')
  assert.ok(menu.includes('returnFocusRef?.current?.focus()'), 'focus returns to the trigger')
  assert.ok(menu.includes('FOCUSABLE_SELECTOR'), 'drawer traps Tab navigation')
  assert.ok(menu.includes("document.body.style.overflow = 'hidden'"), 'drawer locks background scrolling')
})
