import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { UsersTab } from '../_components/users-tab'

vi.mock('lucide-react', async () => (await import('@/test/lucide-mock')).lucideMock())

const mockToast = vi.fn()
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast: mockToast }) }))

vi.mock('@/components/ui/confirm-dialog', () => ({
  ConfirmDialog: ({ open, onConfirm, title, message, confirmLabel }: any) =>
    open ? (
      <div role="dialog" aria-label={title}>
        <p>{message}</p>
        <button onClick={onConfirm}>{confirmLabel || 'Confirm'}</button>
      </div>
    ) : null,
}))

vi.mock('@/lib/school', () => ({ getSchoolId: () => 'school-1' }))

const mockGet = vi.fn()
const mockPost = vi.fn()
vi.mock('@/lib/http-client', () => ({
  http: { get: (...a: any[]) => mockGet(...a), post: (...a: any[]) => mockPost(...a), patch: vi.fn(), delete: vi.fn() },
}))

const user = {
  id: 'u1', email: 'servant@example.com', firstName: 'Mina', lastName: 'Girgis', isActive: true,
  userRoles: [{ role: { id: 'r1', name: 'servant', displayName: 'Servant' } }], schoolId: 's1',
}

function setup(roles: string[]) {
  localStorage.setItem('user', JSON.stringify({ roles }))
  mockGet.mockImplementation(async (path: string) => (path === '/users' ? [user] : []))
}

beforeEach(() => {
  localStorage.clear()
  mockGet.mockReset()
  mockPost.mockReset()
  mockToast.mockReset()
})

describe('UsersTab — send password reset link', () => {
  it('lets a super admin send a reset link after confirming', async () => {
    setup(['super_admin'])
    mockPost.mockResolvedValue({ message: 'Password reset link sent to se•••@example.com' })
    render(<UsersTab />)
    await userEvent.click(await screen.findByRole('button', { name: /send password reset link to mina girgis/i }))
    expect(within(screen.getByRole('dialog')).getByText(/servant@example.com/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Send link' }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/admin/users/u1/send-password-reset', {}))
    expect(mockToast).toHaveBeenCalledWith('success', 'Password reset link sent', expect.stringContaining('sent to'))
  })

  it('shows an error toast when sending fails', async () => {
    setup(['super_admin'])
    mockPost.mockRejectedValue(new Error('User not found'))
    render(<UsersTab />)
    await userEvent.click(await screen.findByRole('button', { name: /send password reset link/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Send link' }))
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith('error', 'Could not send reset link', 'User not found'))
  })

  it('does not offer the button to a school admin (endpoint is super admin only)', async () => {
    setup(['admin'])
    render(<UsersTab />)
    await screen.findByText('Mina Girgis')
    expect(screen.queryByRole('button', { name: /send password reset link/i })).toBeNull()
  })
})
