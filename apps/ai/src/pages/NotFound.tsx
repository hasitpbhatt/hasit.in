import { Helmet } from 'react-helmet-async'
import { Link } from 'react-router-dom'
import { Card } from '../components/ui'
import { useAuth } from '../lib/useAuth'
import { loginHref } from '../lib/login-redirect'

export default function NotFound() {
  const { user } = useAuth()
  return (
    <>
      <Helmet>
        <title>Page not found — Hasit AI</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <Card className="mx-auto max-w-md p-6 text-center">
        <h1 className="text-lg font-semibold">Page not found</h1>
        <p className="mt-3 text-sm text-muted">The page you're looking for doesn't exist or has been moved.</p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-center">
          {user ? (
            <>
              <Link to="/dashboard" className="btn-primary">Go to Dashboard</Link>
              <Link to="/chat" className="btn-secondary">Open Chat</Link>
            </>
          ) : (
            <>
              <Link to="/" className="btn-primary">Go home</Link>
              <Link to={loginHref('/')} className="btn-secondary">Sign in</Link>
            </>
          )}
        </div>
      </Card>
    </>
  )
}
