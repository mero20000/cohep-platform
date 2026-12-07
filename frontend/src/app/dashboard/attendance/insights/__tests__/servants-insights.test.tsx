import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within, cleanup } from '@testing-library/react'

const state = { lang: 'en' as 'en' | 'ar', search: '' }
const mockGet = vi.fn()
const mockPost = vi.fn()
const mockToast = vi.fn()
const mockReplace = vi.fn()

vi.mock('@/lib/http-client', () => ({ http: { get: (...a: any[]) => mockGet(...a), post: (...a: any[]) => mockPost(...a) } }))
vi.mock('@/lib/school', () => ({ getSchoolId: () => 'school-1' }))
vi.mock('@/lib/use-language', () => ({ useLanguage: () => state.lang }))
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast: mockToast }) }))
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(state.search),
  useRouter: () => ({ replace: mockReplace }),
  usePathname: () => '/dashboard/attendance/insights',
}))

import { ServantsInsights } from '../servants-insights'
import { InsightsClient } from '../insights-client'

const stats = (o: Record<string, unknown> = {}) => ({
  rate: 67, attended: 8, counted: 12, recordCount: 12,
  lastAttendedAt: '2026-11-20T00:00:00.000Z', lastAbsentAt: '2026-12-01T00:00:00.000Z', missedStreak: 0, ...o,
})
const row = (o: Record<string, unknown> = {}) => ({
  servantId: 's1', name: 'Mina George', nameAr: 'مينا جورج', groupId: 'g1', groupName: 'Group A',
  levelId: 'l1', levelName: 'Level 1', stats: stats(), needsCheckIn: false, lastFollowUpAt: null, ...o,
})
const checkIn = (o: Record<string, unknown> = {}) =>
  row({ servantId: 's2', name: 'Sami Ali', nameAr: 'سامي علي', needsCheckIn: true, stats: stats({ missedStreak: 3, rate: 40 }), ...o })
const fresh = row({ servantId: 's3', name: 'Newbie Nabil', nameAr: 'نبيل', stats: stats({ rate: null, attended: 0, counted: 0, recordCount: 0, lastAttendedAt: null, lastAbsentAt: null }) })

const history = {
  servant: { id: 's1', name: 'Mina George', nameAr: 'مينا جورج' },
  stats: stats(),
  records: [
    { sessionId: 'x1', date: '2026-12-01T00:00:00.000Z', groupName: 'Group A', status: 'absent', autoMarked: true, note: null },
    { sessionId: 'x2', date: '2026-11-24T00:00:00.000Z', groupName: 'Group A', status: 'present', autoMarked: false, note: null },
  ],
  followUps: [{ id: 'f1', contactedAt: '2026-11-25T00:00:00.000Z', contactedByName: 'Fr Mark', note: 'Called, was travelling' }],
}

let summary: any[]
let viewer: { canFollowUp: boolean }
beforeEach(() => {
  state.lang = 'en'; state.search = ''
  mockGet.mockReset(); mockPost.mockReset(); mockToast.mockReset(); mockReplace.mockReset()
  summary = [checkIn(), row(), fresh]
  viewer = { canFollowUp: true }
  mockGet.mockImplementation(async (url: string) => {
    if (url.endsWith('/attendance/servants/summary')) return { viewer, servants: summary }
    if (url.includes('/history')) return history
    if (url.endsWith('/attendance/stats')) return { totalSessions: 1, averageAttendanceRate: 90, totalRecords: 1, presentCount: 1, lateCount: 0, absentCount: 0, excusedCount: 0, completedSessions: 1 }
    return []
  })
  mockPost.mockResolvedValue({ id: 'f', contactedAt: '2026-12-07T00:00:00.000Z' })
})

describe('ServantsInsights', () => {
  it('Servants tab fetches summary only after it is opened', async () => {
    render(<InsightsClient />)
    await waitFor(() => expect(screen.getByRole('tab', { name: /servants/i })).toBeInTheDocument())
    expect(mockGet.mock.calls.some(c => String(c[0]).includes('/servants/summary'))).toBe(false)
    fireEvent.click(screen.getByRole('tab', { name: /servants/i }))
    await waitFor(() => expect(mockGet.mock.calls.some(c => String(c[0]).endsWith('/attendance/servants/summary'))).toBe(true))
    expect((await screen.findAllByText('Sami Ali')).length).toBeGreaterThan(0)
    expect(mockReplace).toHaveBeenCalledWith('/dashboard/attendance/insights?tab=servants', { scroll: false })
  })

  it('renders Needs a check-in cards before the full list', async () => {
    render(<ServantsInsights lang="en" />)
    const heading = await screen.findByRole('heading', { name: /needs a check-in/i })
    const card = screen.getByTestId('checkin-s2')
    expect(within(card).getByText('Sami Ali')).toBeInTheDocument()
    expect(within(card).getByText(/Missed last 3 classes/)).toBeInTheDocument()
    expect(within(card).getByText('Group A')).toBeInTheDocument()
    const list = screen.getByRole('heading', { name: /all servants/i })
    expect(heading.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(card).getByRole('button', { name: /contacted/i })).toBeInTheDocument()
  })

  it('a servant with recordCount 0 shows "No records yet" and "—" rate', async () => {
    render(<ServantsInsights lang="en" />)
    const r = await screen.findByTestId('servant-row-s3')
    expect(within(r).getByText(/no records yet/i)).toBeInTheDocument()
    expect(within(r).getByTestId('rate').textContent).toBe('—')
    expect(r.textContent).not.toMatch(/0%/)
  })

  it('shows rate as a percentage with n of m', async () => {
    render(<ServantsInsights lang="en" />)
    const r = await screen.findByTestId('servant-row-s1')
    expect(within(r).getByTestId('rate').textContent).toMatch(/67%/)
    expect(r.textContent).toMatch(/8 of 12/)
  })

  it('Contacted posts the note then refetches and the card disappears', async () => {
    render(<ServantsInsights lang="en" />)
    const card = await screen.findByTestId('checkin-s2')
    fireEvent.click(within(card).getByRole('button', { name: /contacted/i }))
    fireEvent.change(within(card).getByRole('textbox'), { target: { value: 'Spoke on the phone' } })
    summary = [row(), fresh] // after the follow-up Sami no longer needs a check-in
    fireEvent.click(within(card).getByRole('button', { name: /save/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/servants/s2/follow-ups', { note: 'Spoke on the phone' }))
    await waitFor(() => expect(screen.queryByTestId('checkin-s2')).not.toBeInTheDocument())
    expect(mockGet.mock.calls.filter(c => String(c[0]).endsWith('/servants/summary')).length).toBe(2)
  })

  it('omits the note when blank', async () => {
    render(<ServantsInsights lang="en" />)
    const card = await screen.findByTestId('checkin-s2')
    fireEvent.click(within(card).getByRole('button', { name: /contacted/i }))
    fireEvent.click(within(card).getByRole('button', { name: /save/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/servants/s2/follow-ups', {}))
  })

  it('a 403 toasts and closes that card\'s form but keeps every Contacted button', async () => {
    summary = [checkIn(), checkIn({ servantId: 's4', name: 'Other Absent', nameAr: 'غائب آخر' })]
    mockPost.mockRejectedValue(Object.assign(new Error('Servant is outside your scope'), { status: 403 }))
    render(<ServantsInsights lang="en" />)
    const card = await screen.findByTestId('checkin-s2')
    fireEvent.click(within(card).getByRole('button', { name: /contacted/i }))
    fireEvent.click(within(card).getByRole('button', { name: /save/i }))
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith('error', expect.any(String), 'Servant is outside your scope'))
    await waitFor(() => expect(within(card).queryByRole('textbox')).not.toBeInTheDocument())
    expect(screen.getAllByRole('button', { name: /contacted/i })).toHaveLength(2)
  })

  it('hides Contacted on every card when viewer.canFollowUp is false', async () => {
    viewer = { canFollowUp: false }
    summary = [checkIn(), checkIn({ servantId: 's4', name: 'Other Absent' })]
    render(<ServantsInsights lang="en" />)
    await screen.findByTestId('checkin-s4')
    expect(screen.getByTestId('checkin-s2')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /contacted/i })).not.toBeInTheDocument()
  })

  it('treats a missing viewer field, or an old bare-array response, as allowed to follow up', async () => {
    mockGet.mockImplementation(async () => ({ servants: [checkIn()] }))
    const { unmount } = render(<ServantsInsights lang="en" />)
    expect(await screen.findByRole('button', { name: /contacted/i })).toBeInTheDocument()
    unmount()
    mockGet.mockImplementation(async () => [checkIn()])
    render(<ServantsInsights lang="en" />)
    expect(await screen.findByRole('button', { name: /contacted/i })).toBeInTheDocument()
  })

  it('disables the other cards\' Contacted buttons while a follow-up is saving', async () => {
    summary = [checkIn(), checkIn({ servantId: 's4', name: 'Other Absent' })]
    let release!: () => void
    mockPost.mockReturnValue(new Promise<void>(r => { release = r }))
    render(<ServantsInsights lang="en" />)
    const card = await screen.findByTestId('checkin-s2')
    fireEvent.click(within(card).getByRole('button', { name: /contacted/i }))
    fireEvent.click(within(card).getByRole('button', { name: /save/i }))
    const other = within(screen.getByTestId('checkin-s4')).getByRole('button', { name: /contacted/i })
    await waitFor(() => expect(other).toBeDisabled())
    release()
    await waitFor(() => expect(other).not.toBeDisabled())
  })

  it('row click opens history with an auto tag for autoMarked records', async () => {
    render(<ServantsInsights lang="en" />)
    fireEvent.click(await screen.findByTestId('servant-row-s1'))
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/attendance/servants/s1/history'))
    const dialogRows = await screen.findAllByTestId('history-record')
    expect(dialogRows).toHaveLength(2)
    expect(within(dialogRows[0]).getByText(/^auto$/i)).toBeInTheDocument()
    expect(within(dialogRows[1]).queryByText(/^auto$/i)).not.toBeInTheDocument()
    expect(screen.getByText('Called, was travelling')).toBeInTheDocument()
    expect(screen.getByText(/Fr Mark/)).toBeInTheDocument()
  })

  it('filters the list by group', async () => {
    summary = [row(), row({ servantId: 's9', name: 'Other Person', groupId: 'g2', groupName: 'Group B' })]
    render(<ServantsInsights lang="en" />)
    await screen.findByTestId('servant-row-s9')
    fireEvent.change(screen.getByLabelText(/group/i), { target: { value: 'g2' } })
    expect(screen.queryByTestId('servant-row-s1')).not.toBeInTheDocument()
    expect(screen.getByTestId('servant-row-s9')).toBeInTheDocument()
  })

  it('shows an empty state when nobody is in scope', async () => {
    summary = []
    render(<ServantsInsights lang="en" />)
    expect(await screen.findByText(/no servants to show/i)).toBeInTheDocument()
  })

  it('error state offers Retry', async () => {
    mockGet.mockRejectedValueOnce(new Error('boom'))
    render(<ServantsInsights lang="en" />)
    const retry = await screen.findByRole('button', { name: /retry/i })
    fireEvent.click(retry)
    expect((await screen.findAllByText('Sami Ali')).length).toBeGreaterThan(0)
  })

  it('Arabic copy renders when lang is ar', async () => {
    state.lang = 'ar'
    render(<ServantsInsights lang="ar" />)
    expect(await screen.findByRole('heading', { name: 'يحتاجون إلى افتقاد' })).toBeInTheDocument()
    expect(screen.getAllByText('سامي علي').length).toBeGreaterThan(0)
    expect(screen.getAllByText('غاب عن آخر 3 حصص').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'تم التواصل' })).toBeInTheDocument()
    expect(screen.getByText('لا توجد سجلات بعد')).toBeInTheDocument()
  })

  it('shows Arabic group and level names in the Arabic UI (English as the fallback) and English names in English', async () => {
    summary = [
      row({ servantId: 'a', name: 'Anna', nameAr: 'آنا', groupName: 'Group A', groupNameAr: 'المجموعة أ', levelName: 'Level 1', levelNameAr: 'المستوى ١' }),
      row({ servantId: 'b', name: 'Boula', nameAr: 'بولا', groupId: 'g2', groupName: 'Group B', groupNameAr: null, levelId: 'l2', levelName: 'Level 2', levelNameAr: null }),
    ]
    state.lang = 'ar'
    const { unmount } = render(<ServantsInsights lang="ar" />)
    const rowA = await screen.findByTestId('servant-row-a')
    expect(rowA.textContent).toContain('المجموعة أ')
    expect(rowA.textContent).toContain('المستوى ١')
    expect(rowA.textContent).not.toContain('Group A')
    // No Arabic name: fall back to the English one.
    expect(screen.getByTestId('servant-row-b').textContent).toContain('Group B')
    // The filter dropdowns follow the same rule.
    expect(screen.getByRole('option', { name: 'المجموعة أ' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Group B' })).toBeInTheDocument()
    unmount()

    state.lang = 'en'
    render(<ServantsInsights lang="en" />)
    expect((await screen.findByTestId('servant-row-a')).textContent).toContain('Group A')
  })

  it('uses correct Arabic number agreement for 1, 2, 3-10 and 11+', async () => {
    state.lang = 'ar'
    summary = [1, 2, 5, 11].map(n => checkIn({ servantId: `c${n}`, name: `N${n}`, nameAr: `خادم ${n}`, stats: stats({ missedStreak: n }) }))
    render(<ServantsInsights lang="ar" />)
    const text = (id: string) => within(screen.getByTestId(`checkin-${id}`)).getByTestId('missed').textContent
    await screen.findByTestId('checkin-c1')
    expect(text('c1')).toBe('غاب عن آخر حصة')
    expect(text('c2')).toBe('غاب عن آخر حصتين')
    expect(text('c5')).toBe('غاب عن آخر 5 حصص')
    expect(text('c11')).toBe('غاب عن آخر 11 حصة')
  })
})

describe('ServantsInsights history drawer', () => {
  const deferred = <T,>() => {
    let resolve!: (v: T) => void, reject!: (e: any) => void
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
    return { promise, resolve, reject }
  }
  const historyFor = (id: string, name: string) => ({ ...history, servant: { id, name, nameAr: null }, records: [{ ...history.records[1], sessionId: `r-${id}`, groupName: `Group of ${name}` }] })
  const setup = () => {
    summary = [row(), row({ servantId: 's5', name: 'Beta Person' })]
    const a = deferred<any>(), b = deferred<any>()
    mockGet.mockImplementation(async (url: string) => {
      if (url.endsWith('/servants/summary')) return { viewer, servants: summary }
      if (url.includes('/servants/s1/history')) return a.promise
      if (url.includes('/servants/s5/history')) return b.promise
      return []
    })
    return { a, b }
  }

  it('ignores a late response for a servant the user moved on from', async () => {
    const { a, b } = setup()
    render(<ServantsInsights lang="en" />)
    fireEvent.click(await screen.findByTestId('servant-row-s1'))
    fireEvent.click(screen.getByRole('button', { name: /close/i }))
    fireEvent.click(await screen.findByTestId('servant-row-s5'))
    b.resolve(historyFor('s5', 'Beta Person'))
    expect(await screen.findByText('Group of Beta Person')).toBeInTheDocument()
    a.resolve(historyFor('s1', 'Mina George'))
    await new Promise(r => setTimeout(r, 20))
    expect(screen.queryByText('Group of Mina George')).not.toBeInTheDocument()
    expect(screen.getByText('Group of Beta Person')).toBeInTheDocument()
  })

  it('ignores a late error for a servant the user moved on from', async () => {
    const { a, b } = setup()
    render(<ServantsInsights lang="en" />)
    fireEvent.click(await screen.findByTestId('servant-row-s1'))
    fireEvent.click(screen.getByRole('button', { name: /close/i }))
    fireEvent.click(await screen.findByTestId('servant-row-s5'))
    b.resolve(historyFor('s5', 'Beta Person'))
    await screen.findByText('Group of Beta Person')
    a.reject(new Error('stale failure'))
    await new Promise(r => setTimeout(r, 20))
    expect(screen.queryByText('stale failure')).not.toBeInTheDocument()
    expect(screen.getByText('Group of Beta Person')).toBeInTheDocument()
  })

  it('a response that lands after the drawer was closed does not reopen or fill it', async () => {
    const { a } = setup()
    render(<ServantsInsights lang="en" />)
    fireEvent.click(await screen.findByTestId('servant-row-s1'))
    fireEvent.click(screen.getByRole('button', { name: /close/i }))
    a.resolve(historyFor('s1', 'Mina George'))
    await new Promise(r => setTimeout(r, 20))
    expect(screen.queryByTestId('history-record')).not.toBeInTheDocument()
  })

  it('history error shows the message and Retry reloads it', async () => {
    let calls = 0
    mockGet.mockImplementation(async (url: string) => {
      if (url.endsWith('/servants/summary')) return { viewer, servants: summary }
      if (url.includes('/history')) { if (++calls === 1) throw new Error('History unavailable'); return history }
      return []
    })
    render(<ServantsInsights lang="en" />)
    fireEvent.click(await screen.findByTestId('servant-row-s1'))
    expect(await screen.findByText('History unavailable')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))
    expect(await screen.findAllByTestId('history-record')).toHaveLength(2)
    expect(screen.queryByText('History unavailable')).not.toBeInTheDocument()
  })

  it('closing the drawer removes the history', async () => {
    render(<ServantsInsights lang="en" />)
    fireEvent.click(await screen.findByTestId('servant-row-s1'))
    await screen.findAllByTestId('history-record')
    fireEvent.click(screen.getByRole('button', { name: /close/i }))
    await waitFor(() => expect(screen.queryByTestId('history-record')).not.toBeInTheDocument())
  })

  it('shows the contact log for someone else but not on the viewer\'s own history', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 's1' }))
    try {
      render(<ServantsInsights lang="en" />)
      fireEvent.click(await screen.findByTestId('servant-row-s1')) // own history: history.servant.id === 's1'
      await screen.findAllByTestId('history-record')
      expect(screen.queryByText(/contact log/i)).not.toBeInTheDocument()
      expect(screen.queryByText("Nobody has reached out yet")).not.toBeInTheDocument()
    } finally {
      localStorage.removeItem('user')
    }
    // Someone else (no matching logged-in user): the log is shown.
    cleanup()
    render(<ServantsInsights lang="en" />)
    fireEvent.click(await screen.findByTestId('servant-row-s1'))
    expect(await screen.findByText(/contact log/i)).toBeInTheDocument()
  })
})

describe('InsightsClient deep link', () => {
  it('?tab=servants opens the Servants tab', async () => {
    state.search = 'tab=servants'
    render(<InsightsClient />)
    expect((await screen.findAllByText('Sami Ali')).length).toBeGreaterThan(0)
    expect(screen.getByRole('tab', { name: /servants/i })).toHaveAttribute('aria-selected', 'true')
  })

  it('?tab=bogus falls back to the Students tab', async () => {
    state.search = 'tab=bogus'
    render(<InsightsClient />)
    await waitFor(() => expect(screen.getByRole('tab', { name: /students/i })).toHaveAttribute('aria-selected', 'true'))
    expect(mockGet.mock.calls.some(c => String(c[0]).includes('/servants/summary'))).toBe(false)
  })
})
