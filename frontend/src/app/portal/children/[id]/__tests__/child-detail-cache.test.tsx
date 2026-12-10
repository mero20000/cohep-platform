import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import ChildDetailPage from '../page'

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'c1' }),
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}))
vi.mock('@/lib/use-language', () => ({ useLanguage: () => 'en' }))
vi.mock('../../../../dashboard/hero', () => ({ default: () => <div data-testid="hero" /> }))
vi.mock('@/components/term-report-modal', () => ({ TermReportModal: () => null }))
vi.mock('@/components/formation-archive-modal', () => ({ FormationArchiveModal: () => null }))
vi.mock('@/components/photo-lightbox', () => ({ PhotoLightbox: () => null }))
vi.mock('@/components/audio-player', () => ({ AudioPlayer: () => null }))

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('@/lib/http-client', () => ({
  http: {
    get: (...a: any[]) => mocks.get(...a),
    post: (...a: any[]) => mocks.post(...a),
  },
}))

const lesson = {
  source: 'lesson',
  lesson: { id: 'l1', title: 'Tenen', sessions: [] },
  subject: { name: 'Hymns' },
  level: { number: 2 },
}
const assessments = [{ id: 'g1', assessmentId: 'a1', title: 'Hymn quiz', subject: 'Hymns', status: 'graded', score: 8, maxScore: 10, percentage: 80, passed: true }]

type Overrides = Partial<Record<'/current-lesson' | '/practice-summary', () => Promise<unknown>>>

function routeGet(overrides: Overrides = {}) {
  mocks.get.mockImplementation((url: string) => {
    const tail = url.replace('/parents/me/children/c1', '')
    const override = overrides[tail as keyof Overrides]
    if (override) return override()
    switch (tail) {
      case '': return Promise.resolve({ firstName: 'Mina', lastName: 'Aziz', studentCode: 'S1', level: { number: 2, name: 'L2' }, group: { name: 'G' } })
      case '/attendance': return Promise.resolve([])
      case '/assessments': return Promise.resolve(assessments)
      case '/progress': return Promise.resolve({ sessions: [], assessments: [] })
      case '/current-lesson': return Promise.resolve(lesson)
      case '/practice-summary': return Promise.resolve({ weeklyCount: 1, weeklyLimit: 3, totalPractices: 4 })
      default: return Promise.resolve([])
    }
  })
}

function renderPage() {
  // Mirror the app-wide defaults (retry: 1) so the per-query retry override is exercised.
  const client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0, staleTime: 30_000 } } })
  return render(<QueryClientProvider client={client}><ChildDetailPage /></QueryClientProvider>)
}

const calls = (tail: string) => mocks.get.mock.calls.filter(([u]) => u === `/parents/me/children/c1${tail}`).length

describe('ChildDetailPage shared child queries', () => {
  beforeEach(() => {
    mocks.get.mockReset()
    mocks.post.mockReset()
  })

  it('fetches current-lesson and assessments once across Practice tab switches', async () => {
    routeGet()
    renderPage()
    await screen.findByText('Practice Together')

    fireEvent.click(screen.getByRole('button', { name: /^Practice$/ }))
    await screen.findByText('Log Practice Session')
    fireEvent.click(screen.getByRole('button', { name: /^Attendance/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Practice$/ }))
    // Served from cache: no spinner, content renders synchronously.
    expect(screen.getByText('Log Practice Session')).toBeInTheDocument()

    expect(calls('/current-lesson')).toBe(1)
    expect(calls('/assessments')).toBe(1)
    expect(calls('/practice-summary')).toBe(1)

    // Assessments seeded from the page's fetchAll populate the report dropdown.
    fireEvent.click(screen.getByText('Report Result'))
    expect(screen.getByRole('option', { name: /Hymn quiz/ })).toBeInTheDocument()
  })

  it('does not retry current-lesson when there is no lesson', async () => {
    routeGet({ '/current-lesson': () => Promise.reject(Object.assign(new Error('nf'), { status: 404 })) })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /^Practice$/ }))
    await screen.findByText('No current lesson available')
    // One attempt per mounting component (card, then panel) and no retries; with the
    // app-wide retry: 1 this would be 4.
    expect(calls('/current-lesson')).toBe(2)
    expect(screen.queryByText('Practice Together')).not.toBeInTheDocument()
  })

  it('still shows the Practice Together card when practice-summary fails', async () => {
    routeGet({ '/practice-summary': () => Promise.reject(new Error('boom')) })
    renderPage()
    await screen.findByText('Practice Together')
    expect(screen.queryByText(/this week/)).not.toBeInTheDocument()
  })

  it('updates the weekly count from the practice response without refetching', async () => {
    routeGet()
    mocks.post.mockResolvedValue({ xpAwarded: 5, weeklyCount: 2, weeklyLimit: 3 })
    renderPage()
    await screen.findByText(/Practiced 1x/)
    fireEvent.click(screen.getByRole('button', { name: /We practiced together!/ }))
    await screen.findByText(/Practiced 2x/)
    await waitFor(() => expect(screen.getByText('+5 XP')).toBeInTheDocument())
    expect(calls('/practice-summary')).toBe(1)
  })
})
