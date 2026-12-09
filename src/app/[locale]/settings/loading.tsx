'use client'

import { useTranslations } from 'next-intl'

export default function SettingsLoading() {
  const t = useTranslations('common')
  return (
    <main className="min-h-screen bg-neutral-50 px-6 pt-24 pb-12" aria-busy="true">
      <div role="status" aria-label={t('loading')} className="mx-auto max-w-container animate-pulse">
        <div className="mx-auto mb-10 h-10 w-48 rounded-lg bg-neutral-200" />
        <div className="mx-auto max-w-3xl space-y-6">
          <div className="h-48 rounded-2xl bg-neutral-200" />
          <div className="h-48 rounded-2xl bg-neutral-200" />
        </div>
      </div>
    </main>
  )
}
