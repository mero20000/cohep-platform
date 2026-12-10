import { renderHook, waitFor, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createQueryWrapper, createTestQueryClient } from '@/test/query-wrapper'
import { usePendingReviewCount, PENDING_REVIEW_BADGE_KEY } from '../use-pending-review-count'
import { usePendingRegistrationsCount, PENDING_REGISTRATIONS_BADGE_KEY } from '../use-pending-registrations-count'
import { useMySchoolQuery } from '../use-my-school'
import { clearSessionCache, getSessionScope, registerSessionQueryClient } from '../session-scope'

const mockGet = vi.fn()
vi.mock('../http-client', () => ({ http: { get: (...a: unknown[]) => mockGet(...a) } }))

let schoolId = 'school-1'
vi.mock('../school', () => ({ getSchoolId: () => schoolId }))

const callsTo = (path: string) => mockGet.mock.calls.filter(c => c[0] === path)

beforeEach(() => {
  mockGet.mockReset()
  schoolId = 'school-1'
  localStorage.clear()
  localStorage.setItem('user', JSON.stringify({ id: 'user-a', roles: ['admin'], schoolId: 'school-1' }))
})

describe('usePendingReviewCount', () => {
  it('shares one request between two consumers (shell + assessments page) and survives re-renders', async () => {
    mockGet.mockResolvedValue({ count: 4 })
    const wrapper = createQueryWrapper()
    const useBoth = () => ({ shell: usePendingReviewCount(true), page: usePendingReviewCount(true) })
    const { result, rerender } = renderHook(useBoth, { wrapper })
    await waitFor(() => expect(result.current.shell).toBe(4))
    expect(result.current.page).toBe(4)
    rerender()
    rerender()
    expect(callsTo('/assessments/pending-review/count')).toHaveLength(1)
    expect(mockGet).toHaveBeenCalledWith('/assessments/pending-review/count', { schoolId: 'school-1' })
  })

  it('returns 0 and sends nothing when disabled', async () => {
    mockGet.mockResolvedValue({ count: 4 })
    const { result } = renderHook(() => usePendingReviewCount(false), { wrapper: createQueryWrapper() })
    await new Promise(r => setTimeout(r, 10))
    expect(result.current).toBe(0)
    expect(mockGet).not.toHaveBeenCalled()
  })

  it('returns 0 when disabled even if a count is cached', async () => {
    mockGet.mockResolvedValue({ count: 4 })
    const client = createTestQueryClient()
    const wrapper = createQueryWrapper(client)
    const { result, rerender } = renderHook(({ on }) => usePendingReviewCount(on), { wrapper, initialProps: { on: true } })
    await waitFor(() => expect(result.current).toBe(4))
    rerender({ on: false })
    expect(result.current).toBe(0)
  })

  it('resolves errors to 0', async () => {
    mockGet.mockRejectedValue(new Error('boom'))
    const { result } = renderHook(() => usePendingReviewCount(true), { wrapper: createQueryWrapper() })
    await waitFor(() => expect(mockGet).toHaveBeenCalled())
    expect(result.current).toBe(0)
  })

  it('keys the cache by school and effective role', async () => {
    mockGet.mockResolvedValue({ count: 2 })
    const client = createTestQueryClient()
    localStorage.setItem('niangelos_active_role', 'servant')
    const { result } = renderHook(() => usePendingReviewCount(true), { wrapper: createQueryWrapper(client) })
    await waitFor(() => expect(result.current).toBe(2))
    // Nothing is fetched before the view-as role is read, so no 'guest' count is ever requested.
    const fetched = client.getQueryCache().findAll({ queryKey: PENDING_REVIEW_BADGE_KEY })
      .filter(q => q.state.dataUpdatedAt > 0).map(q => q.queryKey)
    expect(fetched).toEqual([['badge', 'pending-review', 'school-1', 'servant', 'user-a']])
    expect(callsTo('/assessments/pending-review/count')).toHaveLength(1)
  })

  it('refetches after the badge key is invalidated (e.g. after marking)', async () => {
    mockGet.mockResolvedValueOnce({ count: 3 }).mockResolvedValueOnce({ count: 2 })
    const client = createTestQueryClient()
    const { result } = renderHook(() => usePendingReviewCount(true), { wrapper: createQueryWrapper(client) })
    await waitFor(() => expect(result.current).toBe(3))
    await act(() => client.invalidateQueries({ queryKey: PENDING_REVIEW_BADGE_KEY }))
    await waitFor(() => expect(result.current).toBe(2))
  })
})

describe('usePendingRegistrationsCount', () => {
  const opts = { enabled: true, schoolId: 'school-9', effectiveRole: 'admin' }

  it('returns the length of the pending list and does not refetch on re-render (navigation)', async () => {
    mockGet.mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }])
    const { result, rerender } = renderHook(() => usePendingRegistrationsCount(opts), { wrapper: createQueryWrapper() })
    await waitFor(() => expect(result.current).toBe(3))
    rerender()
    rerender()
    expect(callsTo('/registrations')).toHaveLength(1)
    expect(mockGet).toHaveBeenCalledWith('/registrations', { schoolId: 'school-9', status: 'pending' })
  })

  it('returns 0 for a non-array payload and on error', async () => {
    mockGet.mockResolvedValueOnce({ nope: true })
    const a = renderHook(() => usePendingRegistrationsCount(opts), { wrapper: createQueryWrapper() })
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1))
    expect(a.result.current).toBe(0)

    mockGet.mockRejectedValueOnce(new Error('403'))
    const b = renderHook(() => usePendingRegistrationsCount(opts), { wrapper: createQueryWrapper() })
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2))
    expect(b.result.current).toBe(0)
  })

  it('sends nothing when disabled or without a school', async () => {
    renderHook(() => usePendingRegistrationsCount({ ...opts, enabled: false }), { wrapper: createQueryWrapper() })
    renderHook(() => usePendingRegistrationsCount({ ...opts, schoolId: null }), { wrapper: createQueryWrapper() })
    await new Promise(r => setTimeout(r, 10))
    expect(mockGet).not.toHaveBeenCalled()
  })

  it('keys by school and role, and refetches after approve/reject invalidation', async () => {
    mockGet.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }]).mockResolvedValueOnce([{ id: 'b' }])
    const client = createTestQueryClient()
    const { result } = renderHook(() => usePendingRegistrationsCount(opts), { wrapper: createQueryWrapper(client) })
    await waitFor(() => expect(result.current).toBe(2))
    expect(client.getQueryCache().findAll({ queryKey: PENDING_REGISTRATIONS_BADGE_KEY }).map(q => q.queryKey))
      .toEqual([['badge', 'pending-registrations', 'school-9', 'admin', 'user-a']])
    await act(() => client.invalidateQueries({ queryKey: PENDING_REGISTRATIONS_BADGE_KEY }))
    await waitFor(() => expect(result.current).toBe(1))
  })
})

describe('useMySchoolQuery', () => {
  it('fetches /users/schools/me once for several consumers', async () => {
    mockGet.mockResolvedValue({ name: 'S', church: { name: 'C' } })
    const { result } = renderHook(() => ({ a: useMySchoolQuery(), b: useMySchoolQuery() }), { wrapper: createQueryWrapper() })
    await waitFor(() => expect(result.current.a.data).toEqual({ name: 'S', church: { name: 'C' } }))
    expect(result.current.b.data).toEqual(result.current.a.data)
    expect(callsTo('/users/schools/me')).toHaveLength(1)
  })

  it('maps an empty response to null and does not retry errors', async () => {
    mockGet.mockResolvedValueOnce(undefined)
    const ok = renderHook(() => useMySchoolQuery(), { wrapper: createQueryWrapper() })
    await waitFor(() => expect(ok.result.current.isSuccess).toBe(true))
    expect(ok.result.current.data).toBeNull()

    mockGet.mockRejectedValue(new Error('down'))
    // The production client retries once by default; this hook opts out.
    const client = createTestQueryClient()
    client.setDefaultOptions({ queries: { retry: 1, retryDelay: 0 } })
    const bad = renderHook(() => useMySchoolQuery(), { wrapper: createQueryWrapper(client) })
    await waitFor(() => expect(bad.result.current.isError).toBe(true))
    expect(callsTo('/users/schools/me')).toHaveLength(2)
  })
})

// Logout and login are SPA navigations, so the root QueryClient outlives a session. Simulates a
// second user signing in on the same tab within staleTime: the cache must not be reused.
const signInAs = (id: string | null, token?: string) => {
  localStorage.clear()
  if (id) localStorage.setItem('user', JSON.stringify({ id, roles: ['admin'], schoolId: 'school-1' }))
  if (token) localStorage.setItem('niangelos_token', token)
}
const jwtWithSub = (sub: string) =>
  `h.${btoa(JSON.stringify({ sub })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.s`

describe('session scoping', () => {
  it('scopes by the stored user id, else the token subject (demo guest), else empty', () => {
    signInAs('user-a')
    expect(getSessionScope()).toBe('user-a')
    signInAs(null, jwtWithSub('demo-guest'))
    expect(getSessionScope()).toBe('demo-guest')
    signInAs(null, 'not-a-jwt')
    expect(getSessionScope()).toBe('')
  })

  it('refetches schools/me when another user signs in on the same client, even within staleTime', async () => {
    mockGet.mockResolvedValueOnce({ name: 'School A' }).mockResolvedValueOnce({ name: 'School B' })
    const client = createTestQueryClient()
    const wrapper = createQueryWrapper(client)
    const first = renderHook(() => useMySchoolQuery(), { wrapper })
    await waitFor(() => expect(first.result.current.data).toEqual({ name: 'School A' }))
    first.unmount() // logout: router.push('/auth/login') unmounts the shell

    signInAs('user-b')
    const second = renderHook(() => useMySchoolQuery(), { wrapper })
    await waitFor(() => expect(second.result.current.data).toEqual({ name: 'School B' }))
    expect(callsTo('/users/schools/me')).toHaveLength(2)
  })

  it('refetches schools/me when a staff user switches to the demo guest', async () => {
    mockGet.mockResolvedValueOnce({ name: 'Real school' }).mockResolvedValueOnce({ name: 'Demo school' })
    const client = createTestQueryClient()
    const wrapper = createQueryWrapper(client)
    const first = renderHook(() => useMySchoolQuery(), { wrapper })
    await waitFor(() => expect(first.result.current.data).toEqual({ name: 'Real school' }))
    first.unmount()

    signInAs(null, jwtWithSub('demo-guest'))
    const second = renderHook(() => useMySchoolQuery(), { wrapper })
    await waitFor(() => expect(second.result.current.data).toEqual({ name: 'Demo school' }))
  })

  it('refetches both badge counts for a second user of the same school and role', async () => {
    mockGet.mockImplementation((path: string) => {
      const who = getSessionScope()
      if (path === '/assessments/pending-review/count') return Promise.resolve({ count: who === 'user-a' ? 5 : 1 })
      return Promise.resolve(who === 'user-a' ? [{ id: 'x' }, { id: 'y' }] : [])
    })
    const client = createTestQueryClient()
    const wrapper = createQueryWrapper(client)
    const useBadges = () => ({
      review: usePendingReviewCount(true),
      regs: usePendingRegistrationsCount({ enabled: true, schoolId: 'school-1', effectiveRole: 'admin' }),
    })
    const first = renderHook(useBadges, { wrapper })
    await waitFor(() => expect(first.result.current).toEqual({ review: 5, regs: 2 }))
    first.unmount()

    signInAs('user-b')
    const second = renderHook(useBadges, { wrapper })
    await waitFor(() => expect(second.result.current).toEqual({ review: 1, regs: 0 }))
    expect(callsTo('/assessments/pending-review/count')).toHaveLength(2)
    expect(callsTo('/registrations')).toHaveLength(2)
  })

  it('clearSessionCache drops every cached query of the registered client, and is a no-op without one', async () => {
    expect(() => clearSessionCache()).not.toThrow()
    mockGet.mockResolvedValue({ name: 'School A' })
    const client = createTestQueryClient()
    registerSessionQueryClient(client)
    try {
      const { result, unmount } = renderHook(() => useMySchoolQuery(), { wrapper: createQueryWrapper(client) })
      await waitFor(() => expect(result.current.data).toEqual({ name: 'School A' }))
      unmount()
      expect(client.getQueryCache().getAll()).not.toHaveLength(0)
      clearSessionCache()
      expect(client.getQueryCache().getAll()).toHaveLength(0)
    } finally {
      registerSessionQueryClient(null)
    }
  })
})
