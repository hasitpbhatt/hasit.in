import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Button, Card, Input } from '../components/ui'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useLocale } from '../i18n'

const DELETE_CONFIRMATION = 'DELETE MY FITNESS DATA'

export default function Privacy() {
  const { user, loading } = useAuth()
  const { t } = useLocale()
  const [confirmation, setConfirmation] = useState('')
  const [exporting, setExporting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [exportError, setExportError] = useState(false)
  const [deleteError, setDeleteError] = useState(false)

  const downloadData = async () => {
    setExporting(true)
    setExportError(false)
    try {
      const data = await api.get<unknown>('/fitness/data/export')
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'fitness-data-export.json'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setExportError(true)
    } finally {
      setExporting(false)
    }
  }

  const deleteData = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (confirmation !== DELETE_CONFIRMATION) return

    setDeleting(true)
    setDeleteError(false)
    try {
      await api.post('/fitness/data/delete', { confirmation })
      window.location.assign('/login')
    } catch {
      setDeleteError(true)
      setDeleting(false)
    }
  }

  if (loading) {
    return <p className="text-[13px] text-muted" role="status">{t('common.loading')}</p>
  }

  if (!user) {
    return (
      <Card className="mx-auto max-w-md p-8 text-center">
        <p className="text-[13px] text-muted">{t('leaderboard.signInToSee')}</p>
        <Link to="/login" className="btn-primary mt-4">{t('common.signIn')}</Link>
      </Card>
    )
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5">
      <header>
        <h1 className="text-2xl font-semibold text-content">{t('privacy.title')}</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">{t('privacy.intro')}</p>
      </header>

      <Card className="p-5">
        <h2 className="text-lg font-semibold text-content">{t('privacy.exportTitle')}</h2>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">{t('privacy.exportBody')}</p>
        {exportError && <p className="mt-3 text-[13px] text-danger" role="alert">{t('privacy.exportError')}</p>}
        <Button className="mt-4" onClick={() => void downloadData()} loading={exporting}>
          {t('privacy.exportButton')}
        </Button>
      </Card>

      <Card className="border-danger/30 p-5">
        <h2 className="text-lg font-semibold text-content">{t('privacy.deleteTitle')}</h2>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">{t('privacy.deleteBody')}</p>
        <form className="mt-4 flex flex-col items-start gap-3" onSubmit={(event) => void deleteData(event)}>
          <label htmlFor="delete-fitness-data" className="text-[12px] font-medium text-content">
            {t('privacy.confirmLabel')}
          </label>
          <Input
            id="delete-fitness-data"
            autoComplete="off"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            placeholder={t('privacy.confirmPlaceholder')}
            className="w-full max-w-md"
          />
          {deleteError && <p className="text-[13px] text-danger" role="alert">{t('privacy.deleteError')}</p>}
          <Button
            type="submit"
            variant="danger"
            loading={deleting}
            disabled={confirmation !== DELETE_CONFIRMATION}
          >
            {deleting ? t('privacy.deleting') : t('privacy.deleteButton')}
          </Button>
        </form>
      </Card>
    </div>
  )
}
