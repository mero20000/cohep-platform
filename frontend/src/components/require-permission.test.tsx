import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { RequirePermission } from './require-permission'

function setUser(roles: string[]) {
  localStorage.setItem('user', JSON.stringify({ roles }))
}

describe('RequirePermission', () => {
  beforeEach(() => localStorage.clear())

  it('renders children when role is allowed', async () => {
    setUser(['admin'])
    render(<RequirePermission roles={['admin']}><p>secret</p></RequirePermission>)
    expect(await screen.findByText('secret')).toBeTruthy()
  })

  it('renders children when permission is held', async () => {
    setUser(['admin'])
    render(<RequirePermission permission="servant:view"><p>secret</p></RequirePermission>)
    expect(await screen.findByText('secret')).toBeTruthy()
  })

  it('shows no-access card with dashboard link when denied', async () => {
    setUser(['servant'])
    render(<RequirePermission roles={['super_admin']}><p>secret</p></RequirePermission>)
    expect(await screen.findByText("You don't have access to this page")).toBeTruthy()
    expect(screen.queryByText('secret')).toBeNull()
    expect(screen.getByRole('link').getAttribute('href')).toBe('/dashboard')
  })

  it('shows Arabic text when language is ar', async () => {
    localStorage.setItem('niangelos_language', 'ar')
    setUser(['servant'])
    render(<RequirePermission roles={['super_admin']}><p>secret</p></RequirePermission>)
    expect(await screen.findByText('ليس لديك صلاحية الوصول إلى هذه الصفحة')).toBeTruthy()
  })

  it('renders a skeleton, not no-access, before roles are read', () => {
    // Server render = first paint before any effect (localStorage) has run.
    const html = renderToString(<RequirePermission roles={['super_admin']}><p>secret</p></RequirePermission>)
    expect(html).toContain('require-permission-skeleton')
    expect(html).not.toContain('have access')
    expect(html).not.toContain('secret')
  })
})
