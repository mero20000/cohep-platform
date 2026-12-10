import { render, screen, waitFor } from '@testing-library/react'
import { it, expect, vi, beforeEach, describe } from 'vitest'
import MyServantsPage from '../page'

const mockGet = vi.fn()
let mockLang = 'en'

vi.mock('@/lib/http-client', () => ({
  http: { get: (...args: any[]) => mockGet(...args) },
}))

vi.mock('@/lib/use-language', () => ({
  useLanguage: () => mockLang,
}))

vi.mock('@/lib/school', () => ({ getSchoolId: () => 'school-1' }))
vi.mock('@/lib/asset-url', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/asset-url')>()),
  assetUrl: (u?: string | null) => u ?? '',
}))

const servant = (over: Record<string, unknown>) => ({
  id: 's1',
  firstName: 'Mina',
  lastName: 'Adel',
  groupId: 'g1',
  groupName: 'Group A',
  studentsManaged: 0,
  role: 'servant',
  ...over,
})

describe('MyServantsPage attendance rate', () => {
  beforeEach(() => {
    mockGet.mockReset()
    mockLang = 'en'
  })

  it('shows a dash and no progress bar width when attendanceRate is null', async () => {
    mockGet.mockResolvedValue([servant({ attendanceRate: null })])
    const { container } = render(<MyServantsPage />)

    await waitFor(() => expect(screen.getByText('Mina Adel')).toBeTruthy())

    const label = screen.getByLabelText('No attendance records yet')
    expect(label.textContent).toBe('—')
    expect(screen.queryByText(/%$/)).toBeNull()
    expect(container.querySelector('[style*="width"]')).toBeNull()
  })

  it('uses the Arabic accessible label for a null rate', async () => {
    mockLang = 'ar'
    mockGet.mockResolvedValue([servant({ attendanceRate: null })])
    render(<MyServantsPage />)

    await waitFor(() => expect(screen.getByLabelText('لا توجد سجلات حضور بعد')).toBeTruthy())
  })

  it('shows the percentage and a proportional bar for a numeric rate, including 0', async () => {
    mockGet.mockResolvedValue([
      servant({ id: 's1', firstName: 'Mina', attendanceRate: 50 }),
      servant({ id: 's2', firstName: 'Peter', attendanceRate: 0 }),
    ])
    const { container } = render(<MyServantsPage />)

    await waitFor(() => expect(screen.getByText('50%')).toBeTruthy())
    expect(screen.getByText('0%')).toBeTruthy()
    const widths = Array.from(container.querySelectorAll<HTMLElement>('[style*="width"]')).map((e) => e.style.width)
    expect(widths).toEqual(['50%', '0%'])
    expect(screen.queryByText('—')).toBeNull()
  })

  it('loads a lazy 40px Cloudinary thumbnail for a servant photo', async () => {
    mockGet.mockResolvedValue([servant({ attendanceRate: 50, photoUrl: 'https://res.cloudinary.com/demo/image/upload/v1/servants/mina.jpg' })])
    const { container } = render(<MyServantsPage />)
    await waitFor(() => expect(screen.getByText('Mina Adel')).toBeTruthy())
    const img = container.querySelector('img')!
    expect(img.getAttribute('src')).toBe('https://res.cloudinary.com/demo/image/upload/c_fill,g_face,w_80,h_80,q_auto,f_auto/v1/servants/mina.jpg')
    expect(img.getAttribute('loading')).toBe('lazy')
    expect(img.getAttribute('width')).toBe('40')
  })
})
