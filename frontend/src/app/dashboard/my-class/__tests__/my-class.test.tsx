import { render, screen, fireEvent } from '@testing-library/react'
import { it, expect, vi, beforeEach } from 'vitest'
import MyClassPage from '../page'

const mockGet = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/dashboard/my-class',
}))

vi.mock('@/lib/http-client', () => ({
  http: { get: (...args: any[]) => mockGet(...args) },
}))

vi.mock('@/lib/use-language', () => ({
  useLanguage: () => 'en',
}))

vi.mock('@/lib/asset-url', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/asset-url')>()),
  assetUrl: (u?: string | null) => u ?? '',
}))

describe('MyClassPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGet.mockReset()
  })

  it('shows an empty state when there is no class data', async () => {
    mockGet.mockResolvedValue({
      servant: { id: 'u1' },
      nextSession: null,
      todayLesson: null,
      roster: [],
    })
    render(<MyClassPage />)
    expect(await screen.findByText('No class yet')).toBeInTheDocument()
  })

  it('renders today lesson and roster with follow-up badges', async () => {
    mockGet.mockResolvedValue({
      servant: { id: 'u1', firstName: 'S', lastName: 'T' },
      nextSession: { id: 'n1', scheduledDate: new Date().toISOString(), levelName: 'Level 3', groupName: 'Group A' },
      todayLesson: { lessonId: 'l1', title: 'Kyrie Eleison', titleCoptic: 'ⲕⲩⲣⲓⲉ', levelName: 'Level 3', subjectName: 'Tasbeha', scheduledDate: new Date().toISOString() },
      roster: [
        { studentId: 's1', firstName: 'Mina', lastName: 'A', attendanceRate: 80, lastAttendanceStatus: 'present', likelyAbsent: false, needsFollowUp: true, followUpReasons: ['overdue_review'], notes: [] },
        { studentId: 's2', firstName: 'John', lastName: 'B', attendanceRate: 40, lastAttendanceStatus: 'absent', likelyAbsent: true, needsFollowUp: true, followUpReasons: ['absent_3plus'], notes: [{ note: 'Seems tired', isPrivate: true, createdAt: new Date().toISOString() }] },
      ],
    })
    render(<MyClassPage />)

    expect(await screen.findByText('Kyrie Eleison')).toBeInTheDocument()
    expect(screen.getByText('Mina A')).toBeInTheDocument()
    expect(screen.getByText('John B')).toBeInTheDocument()
    // follow-up chip and likely-absent badge visible
    expect(screen.getAllByText('Follow up')).toHaveLength(2)
    expect(screen.getByText('Likely absent')).toBeInTheDocument()
  })

  it('shows an error state with retry when the request fails', async () => {
    mockGet.mockRejectedValue(new Error('boom'))
    render(<MyClassPage />)

    expect(await screen.findByText("Couldn't load your class")).toBeInTheDocument()
    expect(screen.getByText('Retry')).toBeInTheDocument()

    mockGet.mockResolvedValue({
      servant: { id: 'u1', firstName: 'S', lastName: 'T' },
      nextSession: null,
      todayLesson: null,
      roster: [
        { studentId: 's1', firstName: 'Mina', lastName: 'A', attendanceRate: 80, lastAttendanceStatus: 'present', likelyAbsent: false, needsFollowUp: false, followUpReasons: [], notes: [] },
      ],
    })
    fireEvent.click(screen.getByText('Retry'))
    expect(await screen.findByText('Mina A')).toBeInTheDocument()
  })

  it('expands a student row to show notes', async () => {
    mockGet.mockResolvedValue({
      servant: { id: 'u1' },
      nextSession: null,
      todayLesson: null,
      roster: [
        { studentId: 's2', firstName: 'John', lastName: 'B', attendanceRate: 40, lastAttendanceStatus: 'absent', likelyAbsent: true, needsFollowUp: false, followUpReasons: [], notes: [{ note: 'Seems tired', isPrivate: true, createdAt: new Date().toISOString() }] },
      ],
    })
    render(<MyClassPage />)
    const row = await screen.findByText('John B')
    fireEvent.click(row.closest('button') ?? row)
    expect(screen.getByText('Seems tired')).toBeInTheDocument()
  })

  it('links the next session to attendance with sessionId', async () => {
    mockGet.mockResolvedValue({
      servant: { id: 'u1', firstName: 'S', lastName: 'T' },
      nextSession: { id: 'sess-1', scheduledDate: new Date().toISOString(), levelName: 'Level 1', groupName: 'Group A' },
      todayLesson: null,
      roster: [
        { studentId: 's1', firstName: 'Mina', lastName: 'A', attendanceRate: 80, lastAttendanceStatus: 'present', likelyAbsent: false, needsFollowUp: false, followUpReasons: [], notes: [] },
      ],
    })
    render(<MyClassPage />)
    const cta = await screen.findByRole('link', { name: /take attendance|تسجيل الحضور/i })
    expect(cta.getAttribute('href')).toContain('/dashboard/attendance?sessionId=')
  })

  it('links today lesson title to the curriculum lesson page', async () => {
    mockGet.mockResolvedValue({
      servant: { id: 'u1', firstName: 'S', lastName: 'T' },
      nextSession: null,
      todayLesson: { lessonId: 'l1', title: 'Kyrie Eleison', titleCoptic: 'ⲕⲩⲣⲓⲉ', levelName: 'Level 3', subjectName: 'Tasbeha', scheduledDate: new Date().toISOString() },
      roster: [
        { studentId: 's1', firstName: 'Mina', lastName: 'A', attendanceRate: 80, lastAttendanceStatus: 'present', likelyAbsent: false, needsFollowUp: false, followUpReasons: [], notes: [] },
      ],
    })
    render(<MyClassPage />)
    const link = await screen.findByRole('link', { name: /Kyrie Eleison/i })
    expect(link.getAttribute('href')).toContain('/dashboard/curriculum/lesson/l1')
  })

  it('links the To grade pill to assessments', async () => {
    mockGet.mockResolvedValue({
      servant: { id: 'u1', firstName: 'S', lastName: 'T' },
      nextSession: { id: 'n1', scheduledDate: new Date().toISOString(), levelName: 'Level 3', groupName: 'Group A' },
      todayLesson: { lessonId: 'l1', title: 'Kyrie Eleison', titleCoptic: 'ⲕⲩⲣⲓⲉ', levelName: 'Level 3', subjectName: 'Tasbeha', scheduledDate: new Date().toISOString() },
      roster: [
        { studentId: 's1', firstName: 'Mina', lastName: 'A', attendanceRate: 80, lastAttendanceStatus: 'present', likelyAbsent: false, needsFollowUp: true, followUpReasons: ['ungraded_assessment'], notes: [] },
      ],
    })
    render(<MyClassPage />)
    const user = (await import('@testing-library/user-event')).default.setup()
    const rows = await screen.findAllByRole('button')
    await user.click(rows[0])
    const pill = await screen.findByRole('link', { name: /to grade|بانتظار التقييم/i })
    expect(pill.getAttribute('href')).toBe('/dashboard/assessments')
  })

  it('links roster names to the students page', async () => {
    mockGet.mockResolvedValue({
      servant: { id: 'u1', firstName: 'S', lastName: 'T' },
      nextSession: null,
      todayLesson: null,
      roster: [
        { studentId: 's1', firstName: 'Mina', lastName: 'A', attendanceRate: 80, lastAttendanceStatus: 'present', likelyAbsent: false, needsFollowUp: false, followUpReasons: [], notes: [] },
      ],
    })
    render(<MyClassPage />)
    const link = await screen.findByRole('link', { name: /Mina A/i })
    expect(link.getAttribute('href')).toContain('/dashboard/students')
    expect(link.getAttribute('href')).toContain('search=s1')
  })

  it('requests a lazy, face-cropped Cloudinary thumbnail instead of the full photo', async () => {
    const row = { attendanceRate: 80, lastAttendanceStatus: 'present', likelyAbsent: false, needsFollowUp: false, followUpReasons: [], notes: [] }
    mockGet.mockResolvedValue({
      servant: { id: 'u1', firstName: 'S', lastName: 'T' },
      nextSession: null,
      todayLesson: null,
      roster: [
        { ...row, studentId: 's1', firstName: 'Mina', lastName: 'A', photoUrl: 'https://res.cloudinary.com/demo/image/upload/v1/students/mina.jpg' },
        { ...row, studentId: 's2', firstName: 'John', lastName: 'B', photoUrl: 'https://cdn.example.com/john.jpg' },
      ],
    })
    const { container } = render(<MyClassPage />)
    await screen.findByText('Mina A')
    const imgs = Array.from(container.querySelectorAll('img'))
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual([
      'https://res.cloudinary.com/demo/image/upload/c_fill,g_face,w_80,h_80,q_auto,f_auto/v1/students/mina.jpg',
      // Non-Cloudinary storage is left untouched.
      'https://cdn.example.com/john.jpg',
    ])
    for (const img of imgs) {
      expect(img.getAttribute('loading')).toBe('lazy')
      expect(img.getAttribute('decoding')).toBe('async')
      expect(img.getAttribute('width')).toBe('40')
      expect(img.getAttribute('height')).toBe('40')
    }
  })
})