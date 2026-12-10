import { render, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import PortalLayout from '../layout'

vi.mock('lucide-react', async () => (await import('@/test/lucide-mock')).lucideMock())
const router = vi.hoisted(() => ({ push: () => {}, replace: () => {} }))
vi.mock('next/navigation', () => ({
  // Stable identity, as in Next: the layout's auth effect depends on `router`.
  useRouter: () => router,
  usePathname: () => '/portal',
}))
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: (props: { src: string; alt: string }) => <img src={props.src} alt={props.alt} />,
}))
vi.mock('@/lib/use-language', () => ({ useLanguage: () => 'en' }))
vi.mock('@/lib/analytics', () => ({ track: vi.fn() }))
vi.mock('@/lib/app-badge', () => ({ setAppBadge: vi.fn() }))
vi.mock('@/lib/push', () => ({ syncPushSubscription: vi.fn() }))
vi.mock('@/components/audio-player', () => ({ AudioPlayer: () => null }))

const mocks = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/lib/http-client', () => ({ http: { get: (...a: unknown[]) => mocks.get(...a), patch: vi.fn() } }))

const notiCalls = () => mocks.get.mock.calls.filter(c => c[0] === '/notifications').length

let hidden = false
const setHidden = (value: boolean) => {
  hidden = value
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  hidden = false
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as never
  localStorage.setItem('user', JSON.stringify({ email: 'p@x.org', roles: ['parent'] }))
  mocks.get.mockReset()
  mocks.get.mockResolvedValue({ data: [] })
})

afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
})

describe('PortalLayout notification polling', () => {
  it('polls every 30s while visible, stops while hidden, and refreshes once on return', async () => {
    render(<PortalLayout><div /></PortalLayout>)
    await act(async () => { await Promise.resolve() })
    const initial = notiCalls()
    expect(initial).toBe(1)

    await act(async () => { vi.advanceTimersByTime(30_000) })
    expect(notiCalls()).toBe(initial + 1)

    act(() => setHidden(true))
    await act(async () => { vi.advanceTimersByTime(120_000) })
    expect(notiCalls()).toBe(initial + 1)

    act(() => setHidden(false))
    expect(notiCalls()).toBe(initial + 2)
    await act(async () => { vi.advanceTimersByTime(30_000) })
    expect(notiCalls()).toBe(initial + 3)
  })

  it('does not start polling when mounted in a hidden tab', async () => {
    hidden = true
    render(<PortalLayout><div /></PortalLayout>)
    await act(async () => { await Promise.resolve() })
    const initial = notiCalls()
    await act(async () => { vi.advanceTimersByTime(90_000) })
    expect(notiCalls()).toBe(initial)
  })
})
