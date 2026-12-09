import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Navbar } from '@/components/ui/Navbar'

const prefetch = vi.hoisted(() => vi.fn())

vi.mock('next/navigation', () => ({
  useRouter: () => ({ prefetch, back: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/de/dashboard',
}))
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
vi.mock('@/i18n/routing', () => ({
  Link: ({ href, children, ...props }: React.PropsWithChildren<{ href: string }>) => <a href={href} {...props}>{children}</a>,
}))
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { getUser: () => Promise.resolve({ data: { user: null } }) } }),
}))
vi.mock('@/components/messaging/MessagesIcon', () => ({ MessagesIcon: () => null }))
vi.mock('@/components/ui/LanguagePicker', () => ({ LanguagePicker: () => null }))
vi.mock('@/components/ui/UpgradeModal', () => ({ UpgradeModal: () => null }))

describe('settings navigation', () => {
  beforeEach(() => prefetch.mockClear())

  it('starts fetching settings when the user opens the menu', () => {
    render(<Navbar locale="de" />)
    fireEvent.click(screen.getByRole('button', { name: 'User menu' }))
    expect(screen.getByRole('link', { name: 'settings' })).toBeVisible()
    expect(prefetch).toHaveBeenCalledWith('/de/settings')
  })
})
