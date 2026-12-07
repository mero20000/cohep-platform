import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within, act } from '@testing-library/react'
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
  /** Roster returned as `servantRoster`; undefined = a session without servant attendance. */
  roster: undefined as any[] | undefined,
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
    const servants = state.roster ? { servantRoster: state.roster } : {}
    if (state.saved) return { id: 'sess-1', status: state.status, ...state.extra, ...servants, attendanceRecords: state.saved }
    return { id: 'sess-1', status: state.status, ...state.extra, ...servants, attendanceRecords: state.records ?? (state.twoStudents ? TWO : ONE) }
  }
  return []
})
const mockPost = vi.fn(async (url: string, body?: any) => {
  if ((url.endsWith('/mark') || url.endsWith('/finalize')) && body?.servantRecords && state.roster) {
    // The server stores what was posted: `unmarked` deletes the saved row.
    state.roster = state.roster.map((e: any) => {
      const row = body.servantRecords.find((r: any) => r.servantId === e.servantId)
      return row ? { ...e, status: row.status, note: row.note ?? null, autoMarked: false } : e
    })
  }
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
  state.roster = undefined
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

describe('MarkClient servant attendance', () => {
  const servant = (id: string, first: string, over: Record<string, any> = {}) => ({
    servantId: id, firstName: first, lastName: 'Smith', firstNameAr: null, lastNameAr: null,
    status: 'unmarked', note: null, autoMarked: false, expected: true, ...over,
  })
  const servantBody = (url: string) => mockPost.mock.calls.find(c => String(c[0]).endsWith(url))?.[1]
  const open = async () => {
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
  }

  it('strip is hidden when the response has no servantRoster', async () => {
    await open()
    expect(screen.queryByText(/Servants \(/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/mark', expect.anything()))
    expect(servantBody('/mark')).not.toHaveProperty('servantRecords')
  })

  describe('non-class sessions have no servant attendance', () => {
    const lit = (id: string, first: string) => ({
      student: { id, firstName: first, lastName: 'X', group: { id: 'g-A', name: 'Group A' }, grade: { id: 'gr-1', name: 'Grade 1' } },
      status: 'unmarked', behavior: 0, participation: 0, attendedLiturgy: false, note: '',
    })
    const openLiturgy = async () => {
      state.extra = { type: 'liturgy', scheduledDate: new Date().toISOString(), targets: [{ groupId: 'g-A', group: { name: 'Group A' } }] }
      state.records = [lit('s1', 'Mina')]
      render(<MarkClient />)
      await screen.findByRole('group', { name: /Status - Mina X/i })
    }

    it('a liturgy response without servantRoster shows no strip and posts no servantRecords', async () => {
      localStorage.setItem('user', JSON.stringify({ id: 'sv-1' }))
      await openLiturgy()
      expect(screen.queryByText(/Servants/)).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Present - Mina X/i }))
      fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
      await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/mark', expect.anything()))
      expect(servantBody('/mark')).not.toHaveProperty('servantRecords')
    })

    it('even if a liturgy response carries a servantRoster, nothing servant-related is shown or posted', async () => {
      localStorage.setItem('user', JSON.stringify({ id: 'sv-1' }))
      state.roster = [servant('sv-1', 'Peter')]
      await openLiturgy()
      expect(screen.queryByText(/Servants/)).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Present - Mina X/i }))
      fireEvent.click(screen.getByRole('button', { name: /Save & Finalize/i }))
      const dialog = await screen.findByRole('dialog').catch(() => null)
      if (dialog) fireEvent.click(screen.getByRole('button', { name: /^Finalize$/i }))
      await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/finalize', expect.anything()))
      expect(servantBody('/finalize')).not.toHaveProperty('servantRecords')
      expect(screen.queryByText(/servants? not marked|recorded any servants/i)).not.toBeInTheDocument()
    })
  })

  describe('prefilling the signed-in servant never starts a session by itself', () => {
    // Fake timers starve Testing Library's waitFor, so record the 3 s autosave timers instead and fire them by hand:
    // if the page had scheduled an autosave, running it here would post.
    let autosaves: Array<() => void>
    let timeoutSpy: ReturnType<typeof vi.spyOn>
    beforeEach(() => {
      autosaves = []
      const realSetTimeout = globalThis.setTimeout
      timeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: any, ms?: number, ...rest: any[]) => {
        if (ms === 3000) autosaves.push(fn)
        return realSetTimeout(fn, ms, ...rest)
      }) as any)
    })
    afterEach(() => { timeoutSpy.mockRestore() })
    const settle = async () => {
      await act(async () => { for (const fire of autosaves) fire() })
    }

    it('a scheduled class is not prefilled and posts nothing', async () => {
      localStorage.setItem('user', JSON.stringify({ id: 'sv-1' }))
      state.status = 'scheduled'
      state.roster = [servant('sv-1', 'Peter'), servant('sv-2', 'Paul')]
      await open()
      expect(await screen.findByText('Servants (2)')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Peter Smith/ })).toHaveAttribute('aria-pressed', 'false')
      await settle()
      expect(mockPost).not.toHaveBeenCalled()
    })

    it('an in-progress class prefills the signed-in servant but the 3 s autosave stays quiet; Save then sends them', async () => {
      localStorage.setItem('user', JSON.stringify({ id: 'sv-1' }))
      state.roster = [servant('sv-1', 'Peter'), servant('sv-2', 'Paul')]
      await open()
      await waitFor(() => expect(screen.getByRole('button', { name: /^Peter Smith/ })).toHaveAttribute('aria-pressed', 'true'))
      await settle()
      expect(mockPost).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
      await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/mark', expect.anything()))
      expect(servantBody('/mark').servantRecords).toEqual([{ servantId: 'sv-1', status: 'present' }])
    })

    it('pressing Start Class on a scheduled class starts it, then the prefill applies (and still nothing autosaves)', async () => {
      localStorage.setItem('user', JSON.stringify({ id: 'sv-1' }))
      state.status = 'scheduled'
      state.roster = [servant('sv-1', 'Peter'), servant('sv-2', 'Paul')]
      mockPost.mockImplementationOnce(async () => { state.status = 'in_progress'; return { ok: true } })
      await open()
      expect(await screen.findByText('Servants (2)')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Peter Smith/ })).toHaveAttribute('aria-pressed', 'false')

      fireEvent.click(screen.getByRole('button', { name: /Start Class/i }))
      await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/start'))
      await waitFor(() => expect(screen.getByRole('button', { name: /^Peter Smith/ })).toHaveAttribute('aria-pressed', 'true'))
      await settle()
      expect(mockPost).toHaveBeenCalledTimes(1)
    })
  })

  it('logged-in user is prefilled present and Save posts servantRecords including them', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 'sv-1' }))
    state.roster = [servant('sv-1', 'Peter'), servant('sv-2', 'Paul')]
    await open()
    expect(await screen.findByText('Servants (2)')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: /^Peter Smith/ })).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByRole('button', { name: /^Paul Smith/ })).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/mark', expect.anything()))
    expect(servantBody('/mark').servantRecords).toEqual([{ servantId: 'sv-1', status: 'present' }])
  })

  it("tapping a servant chip then Save posts that servant's status", async () => {
    state.roster = [servant('sv-1', 'Peter'), servant('sv-2', 'Paul')]
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /^Paul Smith/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/mark', expect.anything()))
    expect(servantBody('/mark').servantRecords).toEqual([{ servantId: 'sv-2', status: 'present' }])
  })

  it('Save & Finalize with unmarked expected servants shows the confirm listing names and does not post until confirmed', async () => {
    state.roster = [servant('sv-1', 'Peter'), servant('sv-2', 'Paul'), servant('sv-3', 'Mark')]
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /^Peter Smith/ }))
    fireEvent.click(screen.getByRole('button', { name: /Present - Mina G/i }))
    fireEvent.click(screen.getByRole('button', { name: /Save & Finalize/i }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toMatch(/2 servants not marked will be recorded absent/i)
    expect(dialog.textContent).toMatch(/Paul Smith/)
    expect(dialog.textContent).toMatch(/Mark Smith/)
    expect(dialog.textContent).not.toMatch(/Peter Smith/)
    // Every student is marked, so there is no student line.
    expect(dialog.textContent).not.toMatch(/student\(s\)/)
    expect(mockPost).not.toHaveBeenCalledWith(expect.stringContaining('/finalize'), expect.anything())
    fireEvent.click(screen.getByRole('button', { name: /^Finalize$/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/finalize', expect.anything()))
    expect(servantBody('/finalize').servantRecords).toEqual([{ servantId: 'sv-1', status: 'present' }])
  })

  it('the confirm lists students and servants together when both have unmarked entries', async () => {
    state.twoStudents = true
    state.roster = [servant('sv-1', 'Peter'), servant('sv-2', 'Paul')]
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /^Peter Smith/ }))
    fireEvent.click(screen.getByRole('button', { name: /Late - Mina G/i }))
    fireEvent.click(screen.getByRole('button', { name: /Save & Finalize/i }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toMatch(/1 student\(s\) not marked present, late or excused will be saved as absent/)
    expect(dialog.textContent).toMatch(/1 servant not marked will be recorded absent: Paul Smith/)
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  it('confirm text switches to "haven\'t recorded any servants" when none are marked', async () => {
    state.roster = [servant('sv-1', 'Peter'), servant('sv-2', 'Paul')]
    await open()
    fireEvent.click(screen.getByRole('button', { name: /Present - Mina G/i }))
    fireEvent.click(screen.getByRole('button', { name: /Save & Finalize/i }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toMatch(/You haven't recorded any servants\. All 2 will be recorded absent/)
  })

  it('Cancel in the confirm posts nothing', async () => {
    state.roster = [servant('sv-1', 'Peter')]
    await open()
    fireEvent.click(screen.getByRole('button', { name: /Present - Mina G/i }))
    fireEvent.click(screen.getByRole('button', { name: /Save & Finalize/i }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: /^Cancel/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mockPost).not.toHaveBeenCalled()
  })

  it('finalize with all servants marked skips the confirm', async () => {
    state.roster = [servant('sv-1', 'Peter'), servant('sv-2', 'Paul', { expected: false })]
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /^Peter Smith/ }))
    fireEvent.click(screen.getByRole('button', { name: /Present - Mina G/i }))
    fireEvent.click(screen.getByRole('button', { name: /Save & Finalize/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/attendance/sessions/sess-1/finalize', expect.anything()))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(servantBody('/finalize').servantRecords).toEqual([{ servantId: 'sv-1', status: 'present' }])
  })

  it('completed session renders the strip read-only', async () => {
    state.status = 'completed'
    state.roster = [servant('sv-1', 'Peter', { status: 'late' })]
    render(<MarkClient />)
    expect(await screen.findByText('Servants (1)')).toBeInTheDocument()
    const strip = screen.getByRole('region', { name: 'Servants' })
    expect(within(strip).getByText('Peter Smith')).toBeInTheDocument()
    expect(within(strip).getByText('Late')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Peter Smith/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /All present/i })).not.toBeInTheDocument()
  })

  it('un-marking a just-saved servant and saving again posts unmarked', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 'sv-9' }))
    state.roster = [servant('sv-1', 'Peter')]
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /^Peter Smith/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(1))
    // The save reloads the session, which re-baselines the servant hook to what the server now holds.
    await waitFor(() => expect(mockGet.mock.calls.filter(c => String(c[0]).startsWith('/attendance/sessions/')).length).toBeGreaterThanOrEqual(2))
    // Everyone expected is marked, so the strip is collapsed: expand it, then tap the chip again to un-mark.
    fireEvent.click(await screen.findByRole('button', { name: /^Servants 1\/1/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: /^Peter Smith/ })).toHaveAttribute('aria-pressed', 'true'))
    fireEvent.click(screen.getByRole('button', { name: /^Peter Smith/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(2))
    expect(mockPost.mock.calls[1][1].servantRecords).toEqual([{ servantId: 'sv-1', status: 'unmarked' }])
  })

  it('re-opened session: Save leaves an untouched auto-absent row out of servantRecords', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 'sv-9' }))
    state.roster = [servant('sv-1', 'Peter', { status: 'absent', autoMarked: true }), servant('sv-2', 'Paul')]
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /^Paul Smith/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(1))
    expect(servantBody('/mark').servantRecords).toEqual([{ servantId: 'sv-2', status: 'present' }])
  })

  it('re-opened session with nothing changed keeps the servantRecords key but sends no rows', async () => {
    localStorage.setItem('user', JSON.stringify({ id: 'sv-9' }))
    state.roster = [servant('sv-1', 'Peter', { status: 'absent', autoMarked: true })]
    await open()
    fireEvent.click(screen.getByRole('button', { name: /Present - Mina G/i }))
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(1))
    expect(servantBody('/mark').servantRecords).toEqual([])
  })

  it('shows servant names in Arabic in the Arabic UI confirm', async () => {
    state.lang = 'ar'
    state.roster = [servant('sv-1', 'Peter'), servant('sv-2', 'Paul', { firstNameAr: 'بولس', lastNameAr: 'سمير' })]
    render(<MarkClient />)
    await screen.findByText('الخدام (2)')
    fireEvent.click(screen.getByRole('button', { name: /^Peter Smith/ }))
    fireEvent.click(screen.getByRole('button', { name: /حفظ وإنهاء/ }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toMatch(/بولس سمير/)
  })
})
