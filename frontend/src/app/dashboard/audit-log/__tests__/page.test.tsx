import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { it, expect, vi, beforeEach } from 'vitest'
import AuditLogPage from '../page'

vi.mock('lucide-react', async () => (await import('@/test/lucide-mock')).lucideMock())
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))

const mockGet = vi.fn()
vi.mock('@/lib/http-client', () => ({ http: { get: (...a: any[]) => mockGet(...a) } }))

const entry = {
  id: 'a1',
  action: 'registration.approve',
  entityType: 'school',
  entityId: 's1',
  schoolId: 's1',
  oldValues: { registrationStatus: 'pending' },
  newValues: { registrationStatus: 'approved' },
  metadata: null,
  createdAt: '2026-11-30T10:00:00.000Z',
  user: { id: 'u1', firstName: 'Amir', lastName: 'Admin', email: 'amir@example.com' },
  school: { name: 'St Mark' },
}

beforeEach(() => {
  mockGet.mockReset()
  mockGet.mockResolvedValue({ items: [entry], total: 1, page: 1, limit: 25 })
})

it('lists entries with who, action and school', async () => {
  render(<AuditLogPage />)
  expect(await screen.findByText('Registration approved')).toBeTruthy()
  expect(screen.getByText('Amir Admin')).toBeTruthy()
  expect(screen.getByText('St Mark')).toBeTruthy()
  expect(mockGet).toHaveBeenCalledWith('/admin/audit-logs', { page: '1', limit: '25' })
})

it('reveals before/after details when expanded', async () => {
  render(<AuditLogPage />)
  await userEvent.click(await screen.findByRole('button', { name: /show details/i }))
  expect(screen.getByText(/"approved"/)).toBeTruthy()
  expect(screen.getByText('Before')).toBeTruthy()
})

it('filters by action and returns to page 1', async () => {
  render(<AuditLogPage />)
  await screen.findByText('Registration approved')
  await userEvent.selectOptions(screen.getByRole('combobox'), 'registration.reject')
  await waitFor(() =>
    expect(mockGet).toHaveBeenLastCalledWith('/admin/audit-logs', { page: '1', limit: '25', action: 'registration.reject' }),
  )
})

it('shows an empty state', async () => {
  mockGet.mockResolvedValue({ items: [], total: 0, page: 1, limit: 25 })
  render(<AuditLogPage />)
  expect(await screen.findByText('No audit entries yet')).toBeTruthy()
})
