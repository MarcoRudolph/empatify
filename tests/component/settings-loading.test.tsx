import React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import SettingsLoading from '@/app/[locale]/settings/loading'
import { vi } from 'vitest'

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))

describe('settings route pending state', () => {
  it('gives immediate accessible feedback while the server response is pending', () => {
    render(<SettingsLoading />)
    expect(screen.getByRole('status', { name: 'loading' })).toBeVisible()
  })
})
