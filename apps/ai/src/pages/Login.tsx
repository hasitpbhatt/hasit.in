import { useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Card } from '../components/ui'
import { GoogleButton } from '../components/GoogleButton'
import { useAuth } from '../lib/useAuth'
import { api } from '../lib/api'

import { exchangeCode } from '../../../../src/lib/auth/browser'

/** Referral code stashed by the landing page before sign-in (may be absent). */
function stashedReferral(): string {
  try {
    return localStorage.getItem('freellm_ref') ?? ''
  } catch {
    // storage unavailable
    return ''
  }
}

function safeNext(value: string | null): string {
  return value && /^\/[^/\\]/.test(value) ? value : '/dashboard'
}

export default function Login() {
  const { user, loading, setToken } = useAuth()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const exchanged = useRef(false)
  const [referred] = useState(() => stashedReferral() !== '')
  const [referral] = useState(stashedReferral)

  const redirectTo = safeNext(searchParams.get('next'))
  const signedOut = searchParams.get('signed_out') === '1'
  const hasOAuthCallback = searchParams.has('code') && searchParams.has('session')
  // OAuth failures come back as /login?error=… from the Google callback.
  const rawOAuthError = searchParams.get('error')
  let oauthError: string | null = null
  try {
    oauthError = rawOAuthError ? decodeURIComponent(rawOAuthError) : null
  } catch {
    oauthError = 'Unknown error'
  }
  const oauthErrorMessage = oauthError === 'access_denied'
    ? 'Google sign-in was cancelled.'
    : oauthError === 'auth_failed'
      ? 'Google sign-in could not be completed.'
      : oauthError

  // Handle OAuth callback: exchange code for access token
  useEffect(() => {
    const code = searchParams.get('code')
    const session = searchParams.get('session')
    if (!code || !session || exchanged.current) return
    exchanged.current = true

    exchangeCode(code)
      .then(async ({ accessToken }) => {
        await setToken(accessToken)
        if (referral) {
          try {
            await api.post('/referrals/claim', { code: referral })
            localStorage.removeItem('freellm_ref')
          } catch {
            // A referral failure must never block signing in.
          }
        }
        navigate(redirectTo, { replace: true })
      })
      .catch((err) => {
        console.error('OAuth exchange failed:', err)
        navigate(`/login?error=auth_failed&next=${encodeURIComponent(redirectTo)}`, { replace: true })
      })
  }, [navigate, redirectTo, searchParams, setToken])

  if (!loading && user && !hasOAuthCallback) {
    return <Navigate to={redirectTo} replace />
  }

  return (
    <div className="mx-auto max-w-sm py-12">
      <Card className="p-6">
        <h1 className="text-lg font-semibold">Sign in</h1>
        {signedOut && (
          <p role="status" className="mt-2 rounded-lg border border-gain/40 bg-gain/10 px-3 py-2 text-sm text-gain">
            You have been signed out.
          </p>
        )}
        {referred && (
          <p className="mt-2 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-accent">
            Referred by a friend — you both earn milestone rewards: 50,000 on verified signup, 25,000 on first check-in, 200,000 at 7 days, and 225,000 at 200k Pool tokens (up to 500,000 credits each).
          </p>
        )}
        <p className="mt-1 text-sm text-muted">
          One click with Google — new here? The same button creates your account. No passwords.
        </p>
        <div className="mt-5 flex flex-col gap-3">
          {oauthErrorMessage && (
            <p role="alert" className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn-text">
              Google sign-in failed: {oauthErrorMessage} Try again.
            </p>
          )}
          <GoogleButton next={redirectTo} referral={referral} />
        </div>
      </Card>
    </div>
  )
}
