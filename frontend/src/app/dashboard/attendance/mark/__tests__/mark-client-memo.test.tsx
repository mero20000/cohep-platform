import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { MarkClient } from '../mark-client'

// Pins the roster memoization: a tap or a note keystroke re-renders only the touched row,
// while filtering, keyboard shortcuts and the locked-session guard keep working.

const state = vi.hoisted(() => ({
  status: 'in_progress' as string,
  extra: {} as Record<string, any>,
  /** Renders of each row's avatar, keyed by student name: one per RecordRow render. */
  avatarRenders: {} as Record<string, number>,
}))

const RECORDS = [
  { student: { id: 's1', firstName: 'Mina', lastName: 'G' }, status: 'unmarked', behavior: 0, participation: 0, note: '' },
  { student: { id: 's2', firstName: 'John', lastName: 'D' }, status: 'unmarked', behavior: 0, participation: 0, note: '' },
  { student: { id: 's3', firstName: 'Abanoub', lastName: 'K' }, status: 'unmarked', behavior: 0, participation: 0, note: '' },
]

const mockGet = vi.fn(async (url: string) => {
  if (url.startsWith('/attendance/sessions/')) return { id: 'sess-1', status: state.status, ...state.extra, attendanceRecords: RECORDS }
  return []
})
const mockPost = vi.fn(async () => ({ ok: true }))
vi.mock('@/lib/http-client', () => ({ http: { get: (...a: any[]) => mockGet(...(a as [string])), post: (...a: any[]) => mockPost(...(a as [])), put: vi.fn(async () => ({ ok: true })) } }))
vi.mock('@/lib/use-language', () => ({ useLanguage: () => 'en' }))
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('next/navigation', () => ({ useSearchParams: () => ({ get: (k: string) => (k === 'sessionId' ? 'sess-1' : null) }) }))
vi.mock('@/components/ui/student-avatar', () => ({
  StudentAvatar: ({ name }: { name: string }) => {
    state.avatarRenders[name] = (state.avatarRenders[name] ?? 0) + 1
    return <span data-testid="avatar" />
  },
}))

beforeEach(() => {
  state.status = 'in_progress'
  state.extra = {}
  state.avatarRenders = {}
  localStorage.setItem('user', JSON.stringify({ id: 'user-1' }))
  mockGet.mockClear()
  mockPost.mockClear()
})

const rowOf = (name: RegExp) => screen.getByRole('group', { name }).closest('[data-student-id]') as HTMLElement

describe('MarkClient roster memoization', () => {
  it('tapping a status re-renders only that student row', async () => {
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    const before = { ...state.avatarRenders }
    fireEvent.click(screen.getByRole('button', { name: /Present - Mina G/i }))
    expect(screen.getByRole('button', { name: /Present - Mina G/i }).getAttribute('aria-pressed')).toBe('true')
    expect(state.avatarRenders['Mina G']).toBeGreaterThan(before['Mina G'])
    expect(state.avatarRenders['John D']).toBe(before['John D'])
    expect(state.avatarRenders['Abanoub K']).toBe(before['Abanoub K'])
  })

  it('typing a note re-renders only that student row', async () => {
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - John D/i })).toBeInTheDocument())
    const note = rowOf(/Status - John D/i).querySelector('input[aria-label="Note"]') as HTMLInputElement
    const before = { ...state.avatarRenders }
    fireEvent.change(note, { target: { value: 'h' } })
    fireEvent.change(note, { target: { value: 'hi' } })
    expect(note.value).toBe('hi')
    expect(state.avatarRenders['John D']).toBeGreaterThan(before['John D'])
    expect(state.avatarRenders['Mina G']).toBe(before['Mina G'])
    expect(state.avatarRenders['Abanoub K']).toBe(before['Abanoub K'])
  })

  it('keeps the alphabetical order', async () => {
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    const names = screen.getAllByRole('group', { name: /^Status - / }).map(g => g.getAttribute('aria-label'))
    expect(names).toEqual(['Status - Abanoub K', 'Status - John D', 'Status - Mina G'])
  })

  it('with "unmarked only" on, a student marked afterwards drops out of the list', async () => {
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /Unmarked \(3\)/i }))
    fireEvent.click(screen.getByRole('button', { name: /Present - Mina G/i }))
    expect(screen.queryByRole('group', { name: /Status - Mina G/i })).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: /Status - John D/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Unmarked \(2\)/i })).toBeInTheDocument()
  })

  it('keyboard shortcuts mark the focused row', async () => {
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G/i })).toBeInTheDocument())
    fireEvent.keyDown(rowOf(/Status - Mina G/i), { key: 'a' })
    expect(screen.getByRole('button', { name: /Absent - Mina G/i }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.keyDown(rowOf(/Status - John D/i), { key: 'l' })
    expect(screen.getByRole('button', { name: /Late - John D/i }).getAttribute('aria-pressed')).toBe('true')
  })

  it('keyboard shortcuts do nothing on a finalized session', async () => {
    state.status = 'completed'
    render(<MarkClient />)
    await waitFor(() => expect(screen.getByRole('group', { name: /Status - Mina G \(finalized\)/i })).toBeInTheDocument())
    const row = screen.getByRole('group', { name: /Status - Mina G \(finalized\)/i }).closest('[data-student-id]') as HTMLElement
    fireEvent.keyDown(row, { key: 'p' })
    expect(screen.getByText(/0\/3/)).toBeInTheDocument()
    expect(mockPost).not.toHaveBeenCalled()
  })
})
