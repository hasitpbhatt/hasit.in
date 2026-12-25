import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../lib/useAuth'
import { loginHref } from '../lib/login-redirect'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui'
import AdminModels from '../components/AdminModels'
import AdminPromos from '../components/AdminPromos'
import AdminUsers from '../components/AdminUsers'
import AdminEmailBlocks from '../components/AdminEmailBlocks'
import AdminUpstreamProviders from '../components/AdminUpstreamProviders'
import AdminProxies from '../components/AdminProxies'
import AdminAudit from '../components/AdminAudit'
import AdminMonitoring from '../components/AdminMonitoring'

type Tab = 'models' | 'providers' | 'monitoring' | 'proxies' | 'promos' | 'users' | 'blocks' | 'audit'

const TABS: { id: Tab; label: string }[] = [
  { id: 'models', label: 'Model catalog' },
  { id: 'providers', label: 'Upstream providers' },
  { id: 'monitoring', label: 'Monitoring' },
  { id: 'proxies', label: 'Proxies' },
  { id: 'promos', label: 'Promo codes' },
  { id: 'users', label: 'Users' },
  { id: 'blocks', label: 'Email blocks' },
  { id: 'audit', label: 'Audit log' },
]

export default function Admin() {
  const { user, loading: authLoading } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get('tab')
  const tab: Tab =
    rawTab === 'providers' || rawTab === 'monitoring' || rawTab === 'proxies' || rawTab === 'promos' || rawTab === 'users' || rawTab === 'blocks' || rawTab === 'audit' ? rawTab : 'models'

  if (authLoading) {
    return (
      <div className="mx-auto max-w-md py-12 text-center">
        <h1 className="text-lg font-semibold">Admin console</h1>
        <p className="mt-2 text-sm text-muted" role="status">Checking admin access…</p>
      </div>
    )
  }
  if (!user) {
    return (
      <div className="mx-auto max-w-md py-12 text-center">
        <h1 className="text-lg font-semibold">Admin console</h1>
        <p className="mt-2 text-sm text-muted">Sign in as an admin to open this console.</p>
        <Link to={loginHref('/admin')} className="btn-primary mt-4 inline-block">Sign in</Link>
      </div>
    )
  }
  if (user.role !== 'admin') {
    return (
      <div className="mx-auto max-w-md py-12 text-center">
        <h1 className="text-lg font-semibold">Admin console</h1>
        <p className="mt-2 text-sm text-loss" role="alert">Admin access required.</p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Admin console</h1>
        <p className="mt-1 text-sm text-muted">
          Model catalog, upstream providers, monitoring, proxies, promo codes, users, email blocks, and audit log.
        </p>
      </div>
      <Tabs
        value={tab}
        onValueChange={(next) => {
          setSearchParams(next === 'models' ? {} : { tab: next }, { replace: true })
        }}
        className="flex flex-col gap-6"
      >
        <div className="-mx-4 overflow-x-auto px-4">
          <TabsList
            className="flex min-w-max items-center gap-1 border-b border-line pb-1"
            aria-label="Admin sections"
          >
            {TABS.map((t) => (
              <TabsTrigger
                key={t.id}
                value={t.id}
                className="min-h-[44px] flex-none whitespace-nowrap px-3 py-2.5 text-sm font-medium"
              >
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value={tab}>
          {tab === 'models' ? (
            <AdminModels />
          ) : tab === 'providers' ? (
            <AdminUpstreamProviders />
          ) : tab === 'monitoring' ? (
            <AdminMonitoring />
          ) : tab === 'proxies' ? (
            <AdminProxies />
          ) : tab === 'promos' ? (
            <AdminPromos />
          ) : tab === 'users' ? (
            <AdminUsers />
          ) : tab === 'blocks' ? (
            <AdminEmailBlocks />
          ) : (
            <AdminAudit />
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
