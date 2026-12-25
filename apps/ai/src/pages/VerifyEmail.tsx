import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { useAuth } from '../lib/useAuth'
import { loginHref } from '../lib/login-redirect'
import { Card } from '../components/ui'

export default function VerifyEmail() {
  const [searchParams] = useSearchParams()
  const token = searchParams.get('token') ?? ''
  const { refresh } = useAuth()
  const [status, setStatus] = useState<'working' | 'ok' | 'error'>(token ? 'working' : 'error')
  const [message, setMessage] = useState(token ? '' : 'No verification token in the link.')
  const attempted = useRef(false)

  useEffect(() => {
    if (attempted.current) return
    attempted.current = true
    if (!token) return
    api
      .post<{ ok: boolean }>('/auth/verify-email', { token })
      .then(async () => {
        setStatus('ok')
        setMessage('Your email is verified — earning is unlocked.')
        await refresh()
      })
      .catch((err: unknown) => {
        const raw = err instanceof Error ? err.message : 'Verification failed.'
        setStatus('error')
        setMessage(
          raw.startsWith('No route for /api/auth/verify-email')
            ? 'Email verification links are no longer needed. Sign in again to refresh your verified status.'
            : raw,
        )
      })
  }, [token, refresh])

  return (
    <Card className="mx-auto max-w-md p-8 text-center">
      <h1 className="text-lg font-semibold">
        {status === 'working' ? 'Verifying…' : status === 'ok' ? 'Verified' : 'Verification failed'}
      </h1>
      <p className="mt-2 text-sm text-muted" role="status">
        {status === 'working'
          ? 'Checking your link — this takes a few seconds.'
          : status === 'ok'
            ? 'Your email is verified — daily check-ins, referrals, tasks, and API keys are unlocked on the Earn page.'
            : message}
      </p>
      {status === 'error' && (
        <p className="mt-2 text-sm text-muted">
          <Link to={loginHref('/earn')} className="text-accent hover:underline">Sign in again to refresh verification →</Link>
        </p>
      )}
      {status !== 'working' && (
        <Link to="/earn" className="btn-primary mt-4 inline-block">
          Go to Earn
        </Link>
      )}
    </Card>
  )
}
