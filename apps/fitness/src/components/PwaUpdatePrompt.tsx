import { useEffect, useState } from 'react'
import { Button } from './ui'
import { applyPwaUpdate, PWA_UPDATE_EVENT } from '../lib/pwa'
import { useLocale } from '../i18n'

export function PwaUpdatePrompt() {
  const { t } = useLocale()
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const onUpdate = () => setVisible(true)
    window.addEventListener(PWA_UPDATE_EVENT, onUpdate)
    return () => window.removeEventListener(PWA_UPDATE_EVENT, onUpdate)
  }, [])

  if (!visible) return null

  return (
    <div
      role="status"
      className="fixed bottom-[calc(4.5rem_+_env(safe-area-inset-bottom))] left-4 right-4 z-50 mx-auto flex max-w-md flex-col gap-3 rounded-xl border border-line bg-surface-2 p-4 shadow-xl md:bottom-4 md:left-auto md:right-4"
    >
      <div>
        <p className="font-semibold text-content">{t('ui.newVersion')}</p>
        <p className="text-[12px] text-muted">{t('ui.reloadLatest')}</p>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => setVisible(false)}>
          {t('ui.later')}
        </Button>
        <Button size="sm" onClick={applyPwaUpdate}>
          {t('ui.reload')}
        </Button>
      </div>
    </div>
  )
}
