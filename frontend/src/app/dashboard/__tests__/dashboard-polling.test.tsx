import { renderHook, act, waitFor } from '@testing-library/react'
import { it, expect, vi, beforeEach, afterEach, describe } from 'vitest'
import { fetchPrimaryData, fetchServantCounts, useAsync, useVisibilityAwarePoll } from '../dashboard-client'

const mockGet = vi.fn()
vi.mock('@/lib/http-client', () => ({
  http: { get: (...a: any[]) => mockGet(...a), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
  ToastProvider: ({ children }: any) => <>{children}</>,
}))

vi.mock('@/lib/use-language', () => ({ useLanguage: () => 'en' }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => ({ get: () => null }),
}))

vi.mock('motion/react', () => ({
  motion: { div: ({ children }: any) => <div>{children}</div> },
}))

vi.mock('@/lib/school', () => ({ getSchoolId: () => 'school-1' }))

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  mockGet.mockReset()
})

afterEach(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
  vi.useRealTimers()
})

describe('fetchServantCounts', () => {
  it('filters /users by servant roles server-side and keeps identical counts', async () => {
    mockGet.mockResolvedValue([
      { id: 'a', userRoles: [{ role: { name: 'servant' } }] },
      { id: 'b', userRoles: [{ role: { name: 'group_leader' } }, { role: { name: 'parent' } }] },
      { id: 'c', userRoles: [{ role: { name: 'level_leader' } }] },
      // A backend that ignores roleIn would still return these; the client filter drops them.
      { id: 'd', userRoles: [{ role: { name: 'parent' } }] },
    ])
    const counts = await fetchServantCounts()
    expect(mockGet).toHaveBeenCalledTimes(1)
    expect(mockGet).toHaveBeenCalledWith('/users', { schoolId: 'school-1', roleIn: 'servant,group_leader,level_leader' })
    expect(counts).toEqual({ total: 3, servants: 1, groupLeaders: 1, levelLeaders: 1 })
  })
})

describe('fetchPrimaryData', () => {
  it('requests stats and schools/me in parallel', async () => {
    let resolveStats: (v: any) => void = () => {}
    mockGet.mockImplementation((path: string) => {
      if (path.startsWith('/dashboard/stats')) return new Promise(r => { resolveStats = r })
      if (path === '/users/schools/me') return Promise.resolve({ church: { name: 'St Mark', logoUrl: 'https://cdn/x.png' } })
      return Promise.resolve({})
    })
    const p = fetchPrimaryData()
    // schools/me is issued before stats has resolved
    expect(mockGet).toHaveBeenCalledWith('/dashboard/stats?schoolId=school-1')
    expect(mockGet).toHaveBeenCalledWith('/users/schools/me')
    resolveStats({ totalStudents: 5 })
    await expect(p).resolves.toEqual({ stats: { totalStudents: 5 }, churchLogo: 'https://cdn/x.png', churchName: 'St Mark' })
  })

  it('treats a schools/me failure as non-fatal', async () => {
    mockGet.mockImplementation((path: string) => {
      if (path.startsWith('/dashboard/stats')) return Promise.resolve({ totalStudents: 1 })
      return Promise.reject(new Error('boom'))
    })
    await expect(fetchPrimaryData()).resolves.toEqual({ stats: { totalStudents: 1 }, churchLogo: null, churchName: '' })
  })

  it('still rejects when stats fails', async () => {
    mockGet.mockImplementation((path: string) => {
      if (path.startsWith('/dashboard/stats')) return Promise.reject(new Error('stats down'))
      return Promise.resolve({})
    })
    await expect(fetchPrimaryData()).rejects.toThrow('stats down')
  })
})

describe('useAsync (stale-while-revalidate)', () => {
  it('keeps data and does not raise loading on a refresh, and keeps data on a background error', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce('v1')
    const { result, rerender } = renderHook(({ k, reset }) => useAsync(() => fetcher(), [k, reset], reset), {
      initialProps: { k: 0, reset: 'management:true' },
    })
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.data).toBe('v1'))
    expect(result.current.loading).toBe(false)

    let resolveV2: (v: string) => void = () => {}
    fetcher.mockImplementationOnce(() => new Promise(r => { resolveV2 = r }))
    rerender({ k: 1, reset: 'management:true' })
    expect(result.current.loading).toBe(false)
    expect(result.current.data).toBe('v1')
    await act(async () => { resolveV2('v2') })
    expect(result.current.data).toBe('v2')

    fetcher.mockRejectedValueOnce(new Error('offline'))
    rerender({ k: 2, reset: 'management:true' })
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3))
    await act(async () => {})
    expect(result.current.data).toBe('v2')
    expect(result.current.error).toBe(false)
    expect(result.current.loading).toBe(false)
  })

  it('drops data and shows loading when the reset key changes', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce('mgmt')
    const { result, rerender } = renderHook(({ k, reset }) => useAsync(() => fetcher(), [k, reset], reset), {
      initialProps: { k: 0, reset: 'management:true' },
    })
    await waitFor(() => expect(result.current.data).toBe('mgmt'))

    fetcher.mockImplementationOnce(() => new Promise(() => {}))
    rerender({ k: 0, reset: 'ministry:true' })
    expect(result.current.data).toBeNull()
    expect(result.current.loading).toBe(true)
  })

  it('reports an error when the first load fails', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('x'))
    const { result } = renderHook(() => useAsync(() => fetcher(), [], 'k'))
    await waitFor(() => expect(result.current.error).toBe(true))
    expect(result.current.loading).toBe(false)
    expect(result.current.data).toBeNull()
  })
})

describe('useVisibilityAwarePoll', () => {
  it('polls while visible, pauses while hidden, and refreshes once on return if stale', () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
    const bump = vi.fn()
    const { rerender, unmount } = renderHook(({ k }) => useVisibilityAwarePoll(bump, k, 1000), { initialProps: { k: 0 } })

    act(() => { vi.advanceTimersByTime(1000) })
    expect(bump).toHaveBeenCalledTimes(1)
    rerender({ k: 1 })

    act(() => { setHidden(true) })
    act(() => { vi.advanceTimersByTime(5000) })
    expect(bump).toHaveBeenCalledTimes(1)

    // Last fetch was > interval ago, so becoming visible triggers one refresh.
    act(() => { setHidden(false) })
    expect(bump).toHaveBeenCalledTimes(2)
    rerender({ k: 2 })

    // Polling resumes.
    act(() => { vi.advanceTimersByTime(1000) })
    expect(bump).toHaveBeenCalledTimes(3)

    unmount()
    act(() => { vi.advanceTimersByTime(5000) })
    expect(bump).toHaveBeenCalledTimes(3)
  })

  it('does not refresh on return when the last fetch is recent', () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
    const bump = vi.fn()
    renderHook(() => useVisibilityAwarePoll(bump, 0, 1000))

    act(() => { vi.advanceTimersByTime(300) })
    act(() => { setHidden(true) })
    act(() => { vi.advanceTimersByTime(200) })
    act(() => { setHidden(false) })
    expect(bump).not.toHaveBeenCalled()
  })

  it('does not start polling when mounted in a hidden tab', () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    const bump = vi.fn()
    renderHook(() => useVisibilityAwarePoll(bump, 0, 1000))
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(bump).not.toHaveBeenCalled()
  })
})
