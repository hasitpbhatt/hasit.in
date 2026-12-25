// Render-level UI behavior tests. These render real React components to
// static markup instead of asserting on source strings, so aria attributes,
// link targets, and rendered actions are exercised as users/AT see them.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { HelmetProvider } from 'react-helmet-async'
import { AuthContext, type AuthState } from '../src/lib/authContext'
import { MobileBottomNav } from '../src/components/nav/MobileBottomNav'
import { MobileMenu } from '../src/components/nav/MobileMenu'
import AppShell from '../src/components/AppShell'
import { ConfirmModal } from '../src/components/ui'
import EarnTile from '../src/components/EarnTile'
import ChatMessageContent from '../src/components/ChatMessageContent'
import NotFound from '../src/pages/NotFound'
import Login from '../src/pages/Login'

const USER = {
  id: 'user_render',
  email: 'render@example.com',
  username: 'renderuser',
  display_name: 'Render User',
  avatar_url: null,
  referral_code: 'render01',
  balance_credits: 10_000,
  role: 'user' as const,
  tier: 'free' as const,
  email_verified: 1,
  referred_by: null,
  created_at: 1,
  updated_at: 2,
}

function authState(overrides: Partial<AuthState> = {}): AuthState {
  return {
    user: null,
    accessToken: null,
    loading: false,
    sessionExpired: false,
    logout: async () => {},
    refresh: async () => {},
    setToken: async () => {},
    ...overrides,
  }
}

function render(
  element: React.ReactElement,
  options: { route?: string; auth?: AuthState } = {},
): string {
  return renderToStaticMarkup(
    React.createElement(
      HelmetProvider,
      null,
      React.createElement(
        AuthContext.Provider,
        { value: options.auth ?? authState() },
        React.createElement(
          MemoryRouter,
          { initialEntries: [options.route ?? '/'] },
          element,
        ),
      ),
    ),
  )
}

test('MobileBottomNav renders nothing signed out and puts aria-current on the active anchor signed in', () => {
  const signedOut = render(React.createElement(MobileBottomNav), { route: '/dashboard' })
  assert.equal(signedOut, '')

  const signedIn = render(React.createElement(MobileBottomNav), {
    route: '/chat',
    auth: authState({ user: USER }),
  })
  const anchors = signedIn.match(/<a\b[^>]*>/g) ?? []
  assert.equal(anchors.length, 4)
  const active = anchors.filter((tag) => tag.includes('aria-current="page"'))
  assert.equal(active.length, 1)
  assert.match(active[0], /href="\/chat"/)
  assert.ok(!signedIn.includes('<span aria-current'), 'aria-current is on the anchor, not an inner span')
})

test('MobileMenu renders public and signed-in destinations with anchor-level active state', () => {
  const publicMenu = render(React.createElement(MobileMenu, { open: true, onClose: () => {} }), {
    route: '/',
  })
  assert.ok(publicMenu.includes('role="dialog"'))
  assert.ok(publicMenu.includes('aria-modal="true"'))
  assert.ok(publicMenu.includes('Sign in with Google'))
  assert.ok(publicMenu.includes('Validate'))

  const signedInMenu = render(React.createElement(MobileMenu, { open: true, onClose: () => {} }), {
    route: '/usage',
    auth: authState({ user: USER }),
  })
  assert.ok(signedInMenu.includes('renderuser'))
  assert.ok(signedInMenu.includes('Sign out'))
  const active = signedInMenu.match(/<a\b[^>]*aria-current="page"[^>]*>/g) ?? []
  assert.equal(active.length, 1)
  assert.match(active[0], /href="\/usage"/)
  assert.ok(!signedInMenu.includes('<span aria-current'))
})

test('AppShell renders distinct signed-out and signed-in headers with accessible active nav', () => {
  const signedOut = render(React.createElement(AppShell), { route: '/' })
  assert.ok(signedOut.includes('Sign in'))
  assert.ok(signedOut.includes('aria-label="Open menu"'))
  assert.ok(!signedOut.includes('Sign out'))

  const signedIn = render(React.createElement(AppShell), {
    route: '/chat',
    auth: authState({ user: USER }),
  })
  assert.ok(signedIn.includes('renderuser'))
  assert.ok(signedIn.includes('Sign out'))
  assert.ok(signedIn.includes('>Usage</a>'))
  const active = signedIn.match(/<a\b[^>]*aria-current="page"[^>]*>/g) ?? []
  assert.ok(active.length >= 1)
  assert.ok(active.some((tag) => tag.includes('href="/chat"')))
  assert.ok(!signedIn.includes('<span aria-current'))
})

test('ConfirmModal renders a labelled dialog with custom prompt content and disabled state', () => {
  const html = render(React.createElement(
    ConfirmModal,
    {
      isOpen: true,
      onClose: () => {},
      onConfirm: () => {},
      title: 'Reveal bearer keys',
      message: 'Make sure nobody is watching.',
      confirmText: 'Reveal keys',
      variant: 'primary',
      confirmDisabled: true,
    },
    React.createElement(
      'label',
      null,
      'Reveal bearer keys justification',
      React.createElement('input', { 'aria-label': 'Reveal bearer keys justification' }),
    ),
  ))
  const labelledBy = /aria-labelledby="([^"]+)"/.exec(html)?.[1]
  assert.ok(labelledBy, 'dialog is labelled')
  assert.ok(html.includes(`id="${labelledBy}"`), 'title id matches aria-labelledby')
  assert.ok(html.includes('role="dialog"'))
  assert.ok(html.includes('aria-modal="true"'))
  assert.ok(html.includes('Reveal bearer keys justification'))
  const confirmButton = /<button[^>]*>Reveal keys<\/button>/.exec(html)?.[0] ?? ''
  assert.ok(confirmButton.includes('disabled'), 'confirm is disabled while the prompt input is incomplete')
})

test('EarnTile renders status, reward, and disclosure state', () => {
  const html = render(React.createElement(EarnTile, {
    title: 'Leaderboards',
    subtitle: 'Weekly & all-time',
    status: 'locked',
    reward: 'up to 61k/day',
    actionLabel: 'View',
    onAction: () => {},
  }))
  assert.ok(html.includes('Leaderboards'))
  assert.ok(html.includes('Locked'))
  assert.ok(html.includes('aria-expanded="false"'))
  assert.ok(html.includes('up to 61k/day'))
})

test('ChatMessageContent renders code blocks with a touch-sized copy control', () => {
  const html = render(React.createElement(ChatMessageContent, {
    text: 'Here is code:\n```ts\nconst x = 1\n```\nDone.',
  }))
  assert.ok(html.includes('<pre'))
  assert.ok(html.includes('const x = 1'))
  assert.ok(html.includes('Copy code'))
  assert.ok(html.includes('min-h-[44px]'))
  assert.ok(html.includes('Here is code:'))
  assert.ok(html.includes('Done.'))
})

test('NotFound renders an h1 and session-appropriate actions', () => {
  const signedOut = render(React.createElement(NotFound), { route: '/missing' })
  assert.ok(signedOut.includes('<h1'))
  assert.ok(signedOut.includes('Page not found'))
  assert.ok(signedOut.includes('Go home'))
  assert.ok(signedOut.includes('Sign in'))
  assert.ok(!signedOut.includes('Go to Dashboard'))

  const signedIn = render(React.createElement(NotFound), {
    route: '/missing',
    auth: authState({ user: USER }),
  })
  assert.ok(signedIn.includes('Go to Dashboard'))
  assert.ok(signedIn.includes('Open Chat'))
  assert.ok(!signedIn.includes('Go home'))
})

test('Login renders signed-out confirmation and friendly OAuth errors', () => {
  const signedOut = render(React.createElement(Login), { route: '/login?signed_out=1' })
  assert.ok(signedOut.includes('You have been signed out.'))
  assert.ok(signedOut.includes('Sign in'))

  const denied = render(React.createElement(Login), { route: '/login?error=access_denied&next=%2Fchat' })
  assert.ok(denied.includes('Google sign-in was cancelled.'))
  assert.ok(denied.includes('Try again.'))
  assert.ok(denied.includes('Continue with Google'))
})
