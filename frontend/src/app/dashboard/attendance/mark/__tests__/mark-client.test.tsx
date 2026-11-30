import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { MarkClient } from '../mark-client'

const state = vi.hoisted(() => ({
  params: { sessionId: 'sess-1' as string | null, prefill: null as string | null, subjectItemId: null as string | null },
  twoStudents: false,
  saved: null as any[] | null,
  status: 'in_progress' as string,
  extra: {} as Record<string, any>,
  records: null as any[] | null,
  missed: [] as any[],
  missedFails: false,
  lang: 'en' as 'en' | 'ar',
}))

const TWO = [
  { student: { id: 's1', firstName: 'Mina', lastName: 'G' }, status: 'unmarked', behavior: 0, participation: 0, attendedLiturgy: false, note: '' },
  { student: { id: 's2', firstName: 'John', lastName: 'D' }, status: 'unmarked', behavior: 0, participation: 0, attendedLiturgy: false, note: '' },
]
const ONE = [TWO[0]]

const mockGet = vi.fn(async (url: string) => {
  if (url === '/attendance/missed') {
    if (state.missedFails) throw new Error('boom')
    return state.missed
  }
  if (url.startsWith('/attendance/sessions/')) {
    if (state.saved) return { id: 'sess-1', status: state.status, ...state.extra, attendanceRecords: state.saved }
    return { id: 'sess-1', status: state.status, ...state.extra, attendanceRecords: state.records ?? (state.twoStudents ? TWO : ONE) }
  }
  return []
})
const mockPost = vi.fn(async (url: string, body?: any) => {
  if ((url.endsWith('/mark') || url.endsWith('/finalize')) && body?.records) {
    state.saved = body.records.map((r: any) => ({
      student: r.studentId === 's2' ? { id: 's2', firstName: 'John', lastName: 'D' } : { id: 's1', firstName: 'Mina', lastName: 'G' },
      status: r.status, behavior: 0, participation: 0, attendedLiturgy: false, note: '',
    }))
    return { ok: true }
  }
  return { session: { id: 'sess-1' } }
})
const mockPut = vi.fn(async () => ({ ok: true }))
vi.mock('@/lib/http-client', () => ({ http: { get: (...a: any[]) => mockGet(...a), post: (...a: any[]) => mockPost(...a), put: (...a: any[]) => mockPut(...a) } }))
vi.mock('@/lib/school', () => ({ getSchoolId: () => 'school-1' }))
vi.mock('@/lib/use-language', () => ({ useLanguage: () => state.lang }))
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('next/navigation', () => ({ useSearchParams: () => ({ get: (k: string) => (state.params as any)[k] ?? null }) }))

beforeEach(() => {
  state.params = { sessionId: 'sess-1', prefill: null, subjectItemId: null }
  state.twoStudents = false
  state.saved = null
  state.status = 'in_progress'
  state.extra = {}
  state.records = null
  state.missed = []
  state.missedFails = false
  state.lang = 'en'
  localStorage.setItem('user', JSON.stringify({ id: 'user-1' }))
  mockGet.mockClear()
  mockPost.mockClear()
  mockPut.mockClear()
})

describe('MarkClient', () => {
  it('loads sessionId deep-link and shows status group with save bar', async () => {
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    expect(screen.getByText(/0\/1/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Save$/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Save & Finalize/i })).toBeInTheDocument()
  })

  it('prefill=present does not clobber edits on quiet reload after save', async () => {
    state.params.prefill = 'present'
    state.twoStudents = true
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    // Prefill applied once on initial load: both present.
    await waitFor(() => expect(screen.getByRole('button', { name: /Present - Mina G/i }).getAttribute('aria-pressed')).toBe('true'))
    expect(screen.getByRole('button', { name: /Present - John D/i }).getAttribute('aria-pressed')).toBe('true')

    // Change one record, then save.
    fireEvent.click(screen.getByRole('button', { name: /Absent - Mina G/i }))
    expect(screen.getByRole('button', { name: /Absent - Mina G/i }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith(expect.stringContaining('/mark'), expect.anything()))
    // Quiet reload after save must not force all-present again.
    await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThanOrEqual(2))
    await waitFor(() => expect(screen.getByRole('button', { name: /Absent - Mina G/i }).getAttribute('aria-pressed')).toBe('true'))
    expect(screen.getByRole('button', { name: /Present - John D/i }).getAttribute('aria-pressed')).toBe('true')

    const payload = mockPost.mock.calls.find((c) => String(c[0]).endsWith('/mark'))?.[1]
    const statuses = Object.fromEntries(payload.records.map((r: any) => [r.studentId, r.status]))
    expect(statuses).toEqual({ s1: 'absent', s2: 'present' })
  })

  it('Save & Finalize persists marks, locks the session, and preserves marks on reload', async () => {
    state.twoStudents = true
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Present - Mina G/i }))
    fireEvent.click(screen.getByRole('button', { name: /Present - John D/i }))
    fireEvent.click(screen.getByRole('button', { name: /Save & Finalize/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/finalize', expect.not.objectContaining({ allowUnmarked: expect.anything() })))
    expect(mockPut).not.toHaveBeenCalledWith('/attendance/sessions/sess-1', { status: 'completed' })
    // Quiet reload after finalize must preserve server truth.
    await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThanOrEqual(2))
    await waitFor(() => expect(screen.getByRole('button', { name: /Present - Mina G/i }).getAttribute('aria-pressed')).toBe('true'))
    expect(screen.getByRole('button', { name: /Present - John D/i }).getAttribute('aria-pressed')).toBe('true')
  })

  it('completed session renders read-only with Re-open and finalize lock copy', async () => {
    state.status = 'completed'
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('button', { name: /Re-open/i })).toBeInTheDocument())
    expect(screen.getByText(/finalized|locked|read-only/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Save$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Save & Finalize/i })).not.toBeInTheDocument()
    // No interactive status buttons in read-only mode.
    expect(screen.queryByRole('button', { name: /Present - Mina G/i })).not.toBeInTheDocument()
  })

  it('cancelled session needs no recording: no save/finalize/re-open, and no interactive status controls', async () => {
    state.status = 'cancelled'
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByText(/no attendance recording is needed/i)).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /^Save$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Save & Finalize/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Re-open/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Present - Mina G/i })).not.toBeInTheDocument()
  })

  it('Re-open issues PUT in_progress and reloads the session', async () => {
    state.status = 'completed'
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('button', { name: /Re-open/i })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Re-open/i }))
    await waitFor(() => expect(mockPut).toHaveBeenCalledWith('/attendance/sessions/sess-1', { status: 'in_progress' }))
    await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThanOrEqual(2))
  })

  it('search filters students by name', async () => {
    state.twoStudents = true
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    expect(screen.getByRole('group', { name: /Status - John D/i })).toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox', { name: /Search student name/i }), { target: { value: 'john' } })
    expect(screen.queryByRole('group', { name: /Status - Mina G/i })).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: /Status - John D/i })).toBeInTheDocument()
    expect(screen.getByText(/Showing 1 of 2/i)).toBeInTheDocument()
    // Clearing restores the full list.
    fireEvent.click(screen.getByRole('button', { name: /Clear search/i }))
    expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument()
  })

  it('unmarked-only toggle hides marked students', async () => {
    state.twoStudents = true
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Present - Mina G/i }))
    fireEvent.click(screen.getByRole('button', { name: /Unmarked \(1\)/i }))
    expect(screen.queryByRole('group', { name: /Status - Mina G/i })).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: /Status - John D/i })).toBeInTheDocument()
  })

  it('sorts the roster alphabetically by student name', async () => {
    state.twoStudents = true
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    // DOM order follows the alphabetical roster (John D before Mina G).
    const cards = Array.from(document.querySelectorAll('[data-student-id]'))
    expect(cards.map((c) => c.getAttribute('data-student-id'))).toEqual(['s2', 's1'])
  })

  it('status controls render in compact 4-column layout', async () => {
    render(<MarkClient />)
    const group = await waitFor(() => screen.getByRole('group', { name: /Status - Mina G/i }))
    expect(group.className).toMatch(/grid-cols-4/)
  })

  it('mark-all confirm dialog marks all visible students', async () => {
    state.twoStudents = true
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /All Present/i }))
    // Confirm modal scopes to all visible students in this session.
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    expect(screen.getByText(/all 2 students in this session/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Confirm/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Present - Mina G/i }).getAttribute('aria-pressed')).toBe('true'))
    expect(screen.getByRole('button', { name: /Present - John D/i }).getAttribute('aria-pressed')).toBe('true')
  })
  it('finalizing a class warns that unmarked students become absent, and only then posts', async () => {
    state.twoStudents = true
    const confirm = vi.spyOn(window, 'confirm')
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Late - Mina G/i }))
    fireEvent.click(screen.getByRole('button', { name: /Save & Finalize/i }))
    // An in-page dialog (never window.confirm, which in-app browsers can suppress).
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    expect(screen.getByText(/1 student\(s\) not marked present, late or excused will be saved as absent/)).toBeInTheDocument()
    expect(confirm).not.toHaveBeenCalled()
    expect(mockPost).not.toHaveBeenCalledWith(expect.stringContaining('/finalize'), expect.anything())

    // Cancelling keeps the session open and posts nothing.
    fireEvent.click(screen.getByRole('button', { name: /^Cancel/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mockPost).not.toHaveBeenCalledWith(expect.stringContaining('/finalize'), expect.anything())

    fireEvent.click(screen.getByRole('button', { name: /Save & Finalize/i }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /^Finalize$/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/finalize', expect.anything()))
    const body = mockPost.mock.calls.find(c => String(c[0]).endsWith('/finalize'))![1]
    expect(body.recordedBy).toBe('user-1')
    expect(body.records.map((r: any) => [r.studentId, r.status])).toEqual([['s1', 'late']]) // the unmarked student is left to the server to save as absent
    confirm.mockRestore()
  })

  it('never saves with a placeholder user id: no signed-in user means no request and a visible error', async () => {
    localStorage.removeItem('user')
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Present - Mina G/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => expect(screen.getAllByText(/Could not identify the signed-in user/i).length).toBeGreaterThan(0))
    expect(mockPost).not.toHaveBeenCalledWith(expect.stringContaining('/mark'), expect.anything())
  })

  it('warns before the tab closes while marks are unsaved', async () => {
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Present - Mina G/i }))
    const ev = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
  })

  it('retries the save when the connection comes back', async () => {
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Present - Mina G/i }))
    window.dispatchEvent(new Event('online'))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/mark', expect.objectContaining({ recordedBy: 'user-1' })))
  })

  it('finalizing a class with everyone marked does not ask', async () => {
    state.twoStudents = true
    const confirm = vi.spyOn(window, 'confirm')
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Present - Mina G/i }))
    fireEvent.click(screen.getByRole('button', { name: /Excused - John D/i }))
    fireEvent.click(screen.getByRole('button', { name: /Save & Finalize/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/finalize', expect.anything()))
    expect(confirm).not.toHaveBeenCalled()
    confirm.mockRestore()
  })

  describe('liturgy / event sessions', () => {
    const rec = (id: string, first: string, group: string, grade = 'Grade 1', status = 'unmarked') => ({
      student: { id, firstName: first, lastName: 'X', group: { id: `g-${group}`, name: group }, grade: { id: `gr-${grade}`, name: grade } },
      status, behavior: 0, participation: 0, attendedLiturgy: false, note: '',
    })
    const today = new Date().toISOString()
    const future = new Date(Date.now() + 5 * 86400000).toISOString()

    it('liturgy offers only Present and Absent, with no scores and no liturgy tick', async () => {
      state.extra = { type: 'liturgy', scheduledDate: today, targets: [{ groupId: 'g-A', group: { name: 'Group A' } }] }
      state.records = [rec('s1', 'Mina', 'Group A')]
      render(<MarkClient />)
      await screen.findByRole('group', { name: /Status - Mina X/i })
      expect(screen.getByRole('button', { name: /Present - Mina X/i })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Absent - Mina X/i })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Late - Mina X/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Excused - Mina X/i })).not.toBeInTheDocument()
      expect(screen.queryByText('Details')).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /All Late/i })).not.toBeInTheDocument()
      expect(screen.getByText('Liturgy')).toBeInTheDocument() // type badge
    })

    it('class sessions no longer show an "Attended liturgy" tick', async () => {
      render(<MarkClient />)
      await screen.findByRole('group', { name: /Status - Mina G/i })
      fireEvent.click(screen.getByText('Details'))
      expect(screen.queryByLabelText(/Attended liturgy/i)).not.toBeInTheDocument()
    })

    it('finalizing a liturgy tells you unmarked students become absent, and only then posts', async () => {
      state.extra = { type: 'liturgy', scheduledDate: today }
      state.records = [rec('s1', 'Mina', 'Group A'), rec('s2', 'John', 'Group A')]
      const confirm = vi.spyOn(window, 'confirm')
      render(<MarkClient />)
      await screen.findByRole('group', { name: /Status - Mina X/i })
      fireEvent.click(screen.getByRole('button', { name: /Present - Mina X/i }))
      fireEvent.click(screen.getByRole('button', { name: /Save & Finalize/i }))
      await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
      expect(screen.getByText(/1 student\(s\) not marked present will be saved as absent/)).toBeInTheDocument()
      expect(confirm).not.toHaveBeenCalled()
      expect(mockPost).not.toHaveBeenCalledWith(expect.stringContaining('/finalize'), expect.anything())

      fireEvent.click(screen.getByRole('button', { name: /^Finalize$/i }))
      await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/finalize', expect.objectContaining({ records: expect.any(Array) })))
      confirm.mockRestore()
    })

    it('multi-group sessions show group chips with counts, sections, and filter by group', async () => {
      state.extra = { type: 'liturgy', scheduledDate: today, allGroups: true }
      state.records = [rec('s1', 'Mina', 'Group A', 'Grade 1', 'present'), rec('s2', 'John', 'Group B', 'Grade 2')]
      render(<MarkClient />)
      await screen.findByRole('group', { name: /Status - Mina X/i })
      expect(screen.getByRole('button', { name: /All groups \(1\/2\)/ })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Group A \(1\/1\)/ })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Group B \(0\/1\)/ })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Group B \(0\/1\)/ }))
      expect(screen.queryByRole('group', { name: /Status - Mina X/i })).not.toBeInTheDocument()
      expect(screen.getByRole('group', { name: /Status - John X/i })).toBeInTheDocument()
      expect(screen.getByText(/Showing 1 of 2/i)).toBeInTheDocument()
    })

    it('a group section can be collapsed', async () => {
      state.extra = { type: 'event', title: 'Picnic', scheduledDate: today, allGroups: true }
      state.records = [rec('s1', 'Mina', 'Group A'), rec('s2', 'John', 'Group B')]
      render(<MarkClient />)
      await screen.findByRole('group', { name: /Status - Mina X/i })
      expect(screen.getByText(/Picnic/)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /^Group A 0\/1/ }))
      expect(screen.queryByRole('group', { name: /Status - Mina X/i })).not.toBeInTheDocument()
      expect(screen.getByRole('group', { name: /Status - John X/i })).toBeInTheDocument()
    })

    it('"Mark all" on a group only touches that group', async () => {
      state.extra = { type: 'liturgy', scheduledDate: today, allGroups: true }
      state.records = [rec('s1', 'Mina', 'Group A'), rec('s2', 'John', 'Group B')]
      render(<MarkClient />)
      await screen.findByRole('group', { name: /Status - Mina X/i })
      fireEvent.click(screen.getByRole('button', { name: /Group A \(0\/1\)/ }))
      fireEvent.click(screen.getByRole('button', { name: /All Present/i }))
      fireEvent.click(screen.getByRole('button', { name: /^Confirm|^Yes|^Mark/i }))
      fireEvent.click(screen.getByRole('button', { name: /All groups/ }))
      expect(screen.getByRole('button', { name: /Present - Mina X/i }).getAttribute('aria-pressed')).toBe('true')
      expect(screen.getByRole('button', { name: /Present - John X/i }).getAttribute('aria-pressed')).toBe('false')
    })

    it('a liturgy scheduled for a later day cannot be recorded yet', async () => {
      state.status = 'scheduled'
      state.extra = { type: 'liturgy', scheduledDate: future }
      state.records = [rec('s1', 'Mina', 'Group A')]
      render(<MarkClient />)
      await screen.findByText(/scheduled for .* Attendance can be recorded from that day/i)
      expect(screen.queryByRole('button', { name: /Save/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Start Liturgy/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Present - Mina X/i })).not.toBeInTheDocument()
    })

    it('legacy "recorded" liturgy is shown as finalized and can be re-opened', async () => {
      state.status = 'recorded'
      state.extra = { type: 'liturgy', scheduledDate: '2026-01-04T00:00:00.000Z' }
      state.records = [rec('s1', 'Mina', 'Group A', 'Grade 1', 'present')]
      render(<MarkClient />)
      await screen.findByRole('button', { name: /Re-open/i })
      expect(screen.getByText(/finalized|read-only/i)).toBeInTheDocument()
    })
  })
})


describe('MarkClient — recording a past class', () => {
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return d }
  const emptyState = () => { state.params.sessionId = null }

  it('offers Start Class, Record a past class and the missed list', async () => {
    emptyState()
    state.missed = [{ kind: 'session', sessionId: 'sess-9', date: '2026-11-14', groupId: 'g1', groupName: 'Group A', levelId: null, status: 'scheduled' }]
    render(<MarkClient />)
    expect(await screen.findByRole('button', { name: /^Start Class$/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Record a past class/i })).toBeInTheDocument()
    expect(await screen.findByText(/Nov 14/)).toBeInTheDocument()
    expect(screen.getByText(/Group A/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Record now/i })).toBeInTheDocument()
  })

  it('Record now on an unfinished session opens that session', async () => {
    emptyState()
    state.missed = [{ kind: 'session', sessionId: 'sess-9', date: '2026-11-14', groupId: 'g1', groupName: 'Group A', levelId: null, status: 'scheduled' }]
    render(<MarkClient />)
    fireEvent.click(await screen.findByRole('button', { name: /Record now/i }))
    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/attendance/sessions/sess-9'))
  })

  it('Record now on an inferred day starts a class for that date and group', async () => {
    emptyState()
    state.missed = [{ kind: 'inferred', date: '2026-11-14', groupId: 'g1', groupName: 'Group A', levelId: 'l1' }]
    render(<MarkClient />)
    fireEvent.click(await screen.findByRole('button', { name: /Record now/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/start-class?groupId=g1&levelId=l1&date=2026-11-14'))
  })

  it('lets any servant pick any past date: the picker stops at yesterday and has no lower limit', async () => {
    emptyState()
    localStorage.setItem('user', JSON.stringify({ id: 'u1', roles: ['servant'] }))
    render(<MarkClient />)
    fireEvent.click(await screen.findByRole('button', { name: /Record a past class/i }))
    const input = (await screen.findByLabelText(/Class date/i)) as HTMLInputElement
    expect(input.max).toBe(ymd(daysAgo(1)))
    expect(input.min).toBe('')
  })

  it('starts a class for a date far in the past', async () => {
    emptyState()
    render(<MarkClient />)
    fireEvent.click(await screen.findByRole('button', { name: /Record a past class/i }))
    fireEvent.change(await screen.findByLabelText(/Class date/i), { target: { value: '2025-03-14' } })
    fireEvent.click(screen.getByRole('button', { name: /^Continue$/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/start-class?date=2025-03-14'))
  })

  it('starts a class for the chosen past date', async () => {
    emptyState()
    render(<MarkClient />)
    fireEvent.click(await screen.findByRole('button', { name: /Record a past class/i }))
    fireEvent.change(await screen.findByLabelText(/Class date/i), { target: { value: ymd(daysAgo(2)) } })
    fireEvent.click(screen.getByRole('button', { name: /^Continue$/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith(`/attendance/start-class?date=${ymd(daysAgo(2))}`))
  })

  it('still shows Start Class when the missed list fails to load', async () => {
    emptyState()
    state.missedFails = true
    render(<MarkClient />)
    expect(await screen.findByRole('button', { name: /^Start Class$/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Record now/i })).toBeNull()
  })

  it('shows "Recorded 3 days late" on a late-entry session', async () => {
    state.extra = { type: 'class', scheduledDate: ymd(daysAgo(3)), metadata: { lateEntry: { daysLate: 3, recordedAt: new Date().toISOString() } } }
    render(<MarkClient />)
    expect(await screen.findByText(/Recorded 3 days late/i)).toBeInTheDocument()
  })

  it('warns on Mark All Present for a past-day session only', async () => {
    state.extra = { type: 'class', scheduledDate: ymd(daysAgo(2)) }
    const { unmount } = render(<MarkClient />)
    fireEvent.click(await screen.findByRole('button', { name: /All Present/i }))
    expect(await screen.findByText(/earlier day/i)).toBeInTheDocument()
    unmount()

    state.extra = { type: 'class', scheduledDate: ymd(new Date()) }
    render(<MarkClient />)
    fireEvent.click(await screen.findByRole('button', { name: /All Present/i }))
    await screen.findByRole('dialog')
    expect(screen.queryByText(/earlier day/i)).toBeNull()
  })
})


describe('MarkClient — finding students by name', () => {
  const rec = (id: string, first: string, last: string, firstAr?: string, lastAr?: string, code?: string) => ({
    student: { id, firstName: first, lastName: last, firstNameAr: firstAr, lastNameAr: lastAr, studentCode: code },
    status: 'unmarked', behavior: 0, participation: 0, attendedLiturgy: false, note: '',
  })
  const roster = () => [
    rec('s1', 'Mina', 'Gerges', 'مينا', 'جرجس', 'STU-0042'),
    rec('s2', 'Ahmed', 'Samir', 'أحمد', 'سمير', 'STU-0043'),
    rec('s3', 'José', 'Núñez', undefined, undefined, 'STU-0044'),
  ]
  const searchFor = async (q: string) => {
    state.records = roster()
    render(<MarkClient />)
    await screen.findByRole('searchbox', { name: /Search student name|بحث باسم الطالب/i })
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: q } })
  }
  const shown = () => Array.from(document.querySelectorAll('[data-student-id]')).map((c) => c.getAttribute('data-student-id'))

  it.each([
    ['MINA', ['s1']],
    ['ina', ['s1']],
    ['Mina Gerges', ['s1']],
    ['gerges mina', ['s1']],
    ['mina ge', ['s1']],
    ['Mina    Gerges', ['s1']],
    ['jose nunez', ['s3']],
    ['مينا جرجس', ['s1']],
    ['احمد', ['s2']],
    ['أحمد سمير', ['s2']],
    ['stu-0043', ['s2']],
    ['nobody here', []],
  ])('typing "%s" shows the right students', async (q, ids) => {
    await searchFor(q as string)
    expect(shown()).toEqual(ids)
  })

  it('Mark All applies only to the students the search is showing', async () => {
    await searchFor('mina')
    fireEvent.click(screen.getByRole('button', { name: /All Present/i }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toMatch(/1 students currently shown \(of 3\)/i)
    fireEvent.click(screen.getByRole('button', { name: /^Confirm/i }))
    fireEvent.click(screen.getByRole('button', { name: /Clear search/i }))
    expect(screen.getByRole('button', { name: /Present - Mina Gerges/i }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /Present - Ahmed Samir/i }).getAttribute('aria-pressed')).toBe('false')
  })

  it('Mark All with no search still says it marks everyone in the session', async () => {
    state.records = roster()
    render(<MarkClient />)
    fireEvent.click(await screen.findByRole('button', { name: /All Present/i }))
    expect((await screen.findByRole('dialog')).textContent).toMatch(/all 3 students in this session/i)
  })

  it('in the Arabic UI the roster shows and sorts by Arabic names (falling back to English)', async () => {
    state.lang = 'ar'
    state.records = roster()
    render(<MarkClient />)
    await screen.findByText('مينا جرجس')
    expect(screen.getByText('أحمد سمير')).toBeInTheDocument()
    expect(screen.getByText('José Núñez')).toBeInTheDocument() // no Arabic name: English is shown
    // Arabic alphabetical order: أحمد (alef) before مينا (meem); the English-only student sorts by its English name.
    expect(shown().indexOf('s2')).toBeLessThan(shown().indexOf('s1'))
  })

  it('in the English UI the roster still shows English names', async () => {
    state.records = roster()
    render(<MarkClient />)
    expect(await screen.findByText('Mina Gerges')).toBeInTheDocument()
    expect(screen.queryByText('مينا جرجس')).toBeNull()
  })
})
