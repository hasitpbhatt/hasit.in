import { Link } from 'react-router-dom'
import { Icon } from '../components/icons'
import { useLocale } from '../i18n'

const SUGGESTIONS = ['ui.goDashboard', 'ui.logActivity', 'ui.aiCoach'] as const
const ROUTES = ['/dashboard', '/log', '/coach'] as const
const ICONS = ['home', 'plus-circle', 'chat'] as const

export default function NotFound() {
  const { t } = useLocale()
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-12">
      <div className="text-center">
        <p className="num text-5xl font-bold text-muted">404</p>
        <h1 className="mt-2 text-lg font-semibold text-content">{t('ui.notFoundTitle')}</h1>
        <p className="mt-1 text-[13px] text-muted">{t('ui.notFoundBody')}</p>
      </div>
      <div className="mt-6 flex flex-col gap-2">
        {SUGGESTIONS.map((key, index) => (
          <Link key={ROUTES[index]} to={ROUTES[index]} className="flex min-h-[44px] items-center gap-3 rounded-lg border border-line bg-surface px-3 text-[13px] text-content hover:border-accent/50">
            <span className="text-muted" aria-hidden="true"><Icon name={ICONS[index]} size={18} /></span>
            {t(key)}
          </Link>
        ))}
      </div>
      <div className="mt-4 flex justify-center">
        <Link to="/dashboard" className="btn-primary">{t('ui.goDashboard')}</Link>
      </div>
    </main>
  )
}

