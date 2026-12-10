import { screen, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderWithQuery, createTestQueryClient } from '@/test/query-wrapper'
import { NotificationBell } from './notification-bell'

vi.mock('lucide-react', async () => (await import('@/test/lucide-mock')).lucideMock())

const mocks = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn() }))
vi.mock('@/lib/portal-session', () => ({
  portalGet: (...a: unknown[]) => mocks.get(...a),
  portalPatch: (...a: unknown[]) => mocks.patch(...a),
}))

const LIST = '/student-portal/ABC/me/notifications'
const COUNT = '/student-portal/ABC/me/notifications/unread-count'
const listCalls = () => mocks.get.mock.calls.filter(c => c[1] === LIST)

let unread = 2
beforeEach(() => {
  unread = 2
  mocks.get.mockReset()
  mocks.get.mockImplementation((_code: string, path: string) => {
    if (path === COUNT) return Promise.resolve({ unread })
    if (path === LIST) return Promise.resolve([
      { id: 'n1', type: 'badge_awarded', title: 'New badge', read: false, createdAt: new Date().toISOString() },
    ])
    return Promise.reject(new Error('unexpected ' + path))
  })
})

describe('NotificationBell', () => {
  it('polls only the unread count while closed, and loads the list when opened', async () => {
    renderWithQuery(<NotificationBell code="ABC" lang="en" />)
    await screen.findByRole('button', { name: 'Notifications, 2 unread' })
    expect(listCalls()).toHaveLength(0)

    await userEvent.click(screen.getByRole('button', { name: 'Notifications, 2 unread' }))
    expect(await screen.findByText('New badge')).toBeInTheDocument()
    expect(listCalls()).toHaveLength(1)
  })

  it('refetches the list when the unread count changes while open', async () => {
    const client = createTestQueryClient()
    renderWithQuery(<NotificationBell code="ABC" lang="en" />, { client })
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }))
    await screen.findByText('New badge')
    expect(listCalls()).toHaveLength(1)

    unread = 3
    await act(() => client.refetchQueries({ queryKey: ['student-notifications', 'ABC', 'unread'] }))
    await waitFor(() => expect(listCalls()).toHaveLength(2))
  })

  it('does not fetch the list when the count changes while closed', async () => {
    const client = createTestQueryClient()
    renderWithQuery(<NotificationBell code="ABC" lang="en" />, { client })
    await screen.findByRole('button', { name: 'Notifications, 2 unread' })
    unread = 5
    await act(() => client.refetchQueries({ queryKey: ['student-notifications', 'ABC', 'unread'] }))
    await screen.findByRole('button', { name: 'Notifications, 5 unread' })
    expect(listCalls()).toHaveLength(0)
  })
})
