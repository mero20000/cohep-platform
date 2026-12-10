import { renderHook, waitFor, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createQueryWrapper, createTestQueryClient } from '@/test/query-wrapper'
import { registerSessionQueryClient } from '@/lib/session-scope'
import { useMySchoolQuery } from '@/lib/use-my-school'
import { useAuth } from '../use-auth'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn() }) }))
vi.mock('@logto/react', () => ({ useLogto: () => ({ isAuthenticated: false, signIn: vi.fn(), signOut: vi.fn() }) }))

const mockGet = vi.fn()
vi.mock('@/lib/http-client', () => ({ http: { get: (...a: unknown[]) => mockGet(...a) } }))

const schoolsMeCalls = () => mockGet.mock.calls.filter(c => c[0] === '/users/schools/me')

describe('useAuth: logout and login drop the previous session cache', () => {
  beforeEach(() => {
    localStorage.clear()
    mockGet.mockReset()
    push.mockReset()
    localStorage.setItem('user', JSON.stringify({ id: 'user-a', roles: ['admin'], schoolId: 'school-1' }))
  })
  afterEach(() => {
    registerSessionQueryClient(null)
    vi.unstubAllGlobals()
  })

  it('logs out (SPA), logs in as another user, and refetches schools/me', async () => {
    const client = createTestQueryClient()
    registerSessionQueryClient(client)
    const wrapper = createQueryWrapper(client)
    mockGet.mockResolvedValueOnce({ name: 'School A' }).mockResolvedValueOnce({ name: 'School B' })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (String(url).endsWith('/auth/login')
        ? { accessToken: 'tok-b', user: { id: 'user-b', roles: ['admin'], schoolId: 'school-1' } }
        : {}),
    })))

    const shell = renderHook(() => useMySchoolQuery(), { wrapper })
    await waitFor(() => expect(shell.result.current.data).toEqual({ name: 'School A' }))

    const auth = renderHook(() => useAuth(), { wrapper })
    await act(() => auth.result.current.logout())
    shell.unmount()
    expect(push).toHaveBeenCalledWith('/auth/login')
    expect(client.getQueryCache().getAll()).toHaveLength(0)

    await act(async () => { await auth.result.current.login('b@example.com', 'pw') })

    const next = renderHook(() => useMySchoolQuery(), { wrapper })
    await waitFor(() => expect(next.result.current.data).toEqual({ name: 'School B' }))
    expect(schoolsMeCalls()).toHaveLength(2)
  })
})
