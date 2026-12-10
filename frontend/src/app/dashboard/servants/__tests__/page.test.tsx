import { screen, waitFor, within, fireEvent } from '@testing-library/react'
// Pages under test use react-query (shared badge / school caches), so wrap in a provider.
import { renderWithQuery as render } from '@/test/query-wrapper'
import userEvent from '@testing-library/user-event'
import { it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import ServantsPage from '../page'

vi.mock('next/image', () => ({
  default: (props: any) => {
    const { unoptimized, ...rest } = props
    // eslint-disable-next-line @next/next/no-img-element
    return <img {...rest} />
  },
}))

vi.mock('lucide-react', async () => (await import('@/test/lucide-mock')).lucideMock())

const mockToast = vi.fn()
vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({ toast: mockToast }),
  ToastProvider: ({ children }: any) => <>{children}</>,
}))

const mockGet = vi.fn()
const mockPost = vi.fn()
const mockPatch = vi.fn()
vi.mock('@/lib/http-client', () => ({
  http: { get: (...a: any[]) => mockGet(...a), post: (...a: any[]) => mockPost(...a), patch: (...a: any[]) => mockPatch(...a), delete: vi.fn() },
}))

vi.mock('@/lib/school', () => ({
  getSchoolId: () => 'school-1',
}))

vi.mock('@/lib/grades', () => ({
  fetchGroups: vi.fn().mockResolvedValue([
    { id: 'group-1', name: 'Group A', status: 'active' },
    { id: 'group-2', name: 'Group B', status: 'active' },
  ]),
  fetchActiveGrades: vi.fn().mockResolvedValue([
    { id: 'g1', name: 'Grade 4', status: 'active', groupId: 'group-1', groupName: 'Group A' },
    { id: 'g2', name: 'Grade 5', status: 'active', groupId: 'group-2', groupName: 'Group B' },
  ]),
}))

vi.mock('@/lib/use-permission', () => ({
  usePermission: () => ({
    can: (permission: string) => true,
  }),
}))

vi.mock('@/lib/use-language', () => ({
  useLanguage: () => 'en',
}))

const levels = [
  { id: 'level-1', name: 'Level 1', number: 1, status: 'active' },
]

const baseUser = {
  email: 'base@x.com',
  firstName: 'X',
  lastName: 'Y',
  isActive: true,
  schoolId: 'school-1',
  userRoles: [{ role: { id: 'r1', name: 'servant', displayName: 'Servant' } }],
}

const servants = [
  { id: 'u1', ...baseUser, firstName: 'Malak', lastName: 'Ahmed', email: 'malak@x.com', metadata: { groupId: 'group-1', grade: 'Grade 4' } },
  { id: 'u2', ...baseUser, firstName: 'John', lastName: 'Doe', email: 'john@x.com', metadata: { levelId: 'level-1', groupId: 'group-1' } },
  { id: 'u3', ...baseUser, firstName: 'Sara', lastName: 'Noshy', email: 'sara@x.com', metadata: { teachingSubjects: ['coptic_hymns', 'coptic_rites'] } },
]

const curriculumSubjects = [
  { id: 'sub-1', name: 'Coptic Hymns', color: '#6B21A8' },
  { id: 'sub-2', name: 'Coptic Rites', color: '#B45309' },
]

let origCreateObjectURL: typeof URL.createObjectURL
let origRevokeObjectURL: typeof URL.revokeObjectURL
let origAnchorClick: typeof HTMLAnchorElement.prototype.click

beforeAll(() => {
  origCreateObjectURL = URL.createObjectURL
  origRevokeObjectURL = URL.revokeObjectURL
  origAnchorClick = HTMLAnchorElement.prototype.click
})

afterEach(() => {
  URL.createObjectURL = origCreateObjectURL
  URL.revokeObjectURL = origRevokeObjectURL
  HTMLAnchorElement.prototype.click = origAnchorClick
})

beforeEach(() => {
  mockGet.mockReset()
  mockPost.mockReset()
  mockPatch.mockReset()
  localStorage.clear()
  localStorage.setItem('user', JSON.stringify({ id: 'u1', roles: ['super_admin'] }))
  mockGet.mockImplementation((path: string) => {
    if (path === '/servants') return Promise.resolve(servants)
    if (path === '/curriculum/levels') return Promise.resolve(levels)
    if (path === '/curriculum/subjects') return Promise.resolve(curriculumSubjects)
    if (path.startsWith('/users/schools/me')) return Promise.resolve({})
    return Promise.resolve([])
  })
})

it('fills group when a grade is selected', async () => {
  render(<ServantsPage />)
  await userEvent.click(screen.getAllByText('Add Servant')[0])

  await userEvent.selectOptions(screen.getByLabelText('Grade'), 'Grade 5')

  const groupSelect = screen.getByLabelText('Group')
  expect(groupSelect).toHaveValue('group-2')
})

it('enables group select without a level (group-only assignment)', async () => {
  render(<ServantsPage />)
  await userEvent.click(screen.getByText('Add Servant'))
  const groupSelect = screen.getByLabelText('Group')
  expect(groupSelect).not.toBeDisabled()
  await userEvent.selectOptions(groupSelect, 'group-1')
  expect(groupSelect).toHaveValue('group-1')
})

it('sends grade + group in create metadata and renders grade badge on cards', async () => {
  render(<ServantsPage />)
  await userEvent.click(screen.getByText('Add Servant'))
  fireEvent.change(screen.getByLabelText('First Name *'), { target: { value: 'Malak' } })
  fireEvent.change(screen.getByLabelText('Last Name *'), { target: { value: 'Ahmed' } })
  fireEvent.change(screen.getByLabelText('Email *'), { target: { value: 'malak@x.com' } })
  await userEvent.selectOptions(screen.getByLabelText('Grade'), 'Grade 4')
  await userEvent.click(within(screen.getByRole('group', { name: 'Gender' })).getByRole('button', { name: 'Female' }))
  await userEvent.click(within(screen.getByRole('dialog')).getByText('Add Servant'))
  await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/users', expect.objectContaining({ metadata: expect.objectContaining({ grade: 'Grade 4' }) })))
  expect(await screen.findByText('Grade 4', { selector: 'span' })).toBeInTheDocument()
})

it('requires gender and sends it in create body', async () => {
  render(<ServantsPage />)
  await userEvent.click(screen.getByText('Add Servant'))
  fireEvent.change(screen.getByLabelText('First Name *'), { target: { value: 'Malak' } })
  fireEvent.change(screen.getByLabelText('Last Name *'), { target: { value: 'Ahmed' } })
  fireEvent.change(screen.getByLabelText('Email *'), { target: { value: 'malak@x.com' } })
  await userEvent.click(within(screen.getByRole('dialog')).getByText('Add Servant'))
  expect(screen.getByText('Gender is required')).toBeInTheDocument()
  await userEvent.click(within(screen.getByRole('group', { name: 'Gender' })).getByRole('button', { name: 'Female' }))
  await userEvent.click(within(screen.getByRole('dialog')).getByText('Add Servant'))
  await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/users', expect.objectContaining({ gender: 'female' })))
})

it('preserves gender on open-edit and sends it on PATCH', async () => {
  const withGender = servants.map((s, i) => ({ ...s, gender: i % 2 === 0 ? 'male' : 'female' }))
  mockGet.mockImplementation((path: string) => {
    if (path === '/servants') return Promise.resolve(withGender)
    if (path === '/curriculum/levels') return Promise.resolve(levels)
    if (path === '/curriculum/subjects') return Promise.resolve(curriculumSubjects)
    if (path.startsWith('/users/schools/me')) return Promise.resolve({})
    return Promise.resolve([])
  })

  render(<ServantsPage />)
  await userEvent.click(screen.getByRole('button', { name: 'Table' }))
  await screen.findByRole('table')

  await userEvent.click(screen.getByRole('button', { name: 'Edit Malak' }))

  const genderGroup = screen.getByRole('group', { name: 'Gender' })
  const maleButton = within(genderGroup).getByRole('button', { name: 'Male' })
  expect(maleButton).toHaveClass('bg-blue-600')

  await userEvent.click(within(genderGroup).getByRole('button', { name: 'Female' }))
  await userEvent.click(within(screen.getByRole('dialog')).getByText('Save Changes'))
  await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/users/u1', expect.objectContaining({ gender: 'female' })))
})

it('tints teaching badges with the matching curriculum subject color', async () => {
  render(<ServantsPage />)
  await userEvent.click(screen.getByRole('button', { name: 'Table' }))
  const table = await screen.findByRole('table')

  const hymnsBadge = within(table).getByText('Coptic Hymns')
  expect(hymnsBadge).toBeInTheDocument()
  expect(hymnsBadge).toHaveStyle({ backgroundColor: '#6B21A81a', color: '#6B21A8' })

  const ritesBadge = within(table).getByText('Coptic Rites')
  expect(ritesBadge).toHaveStyle({ backgroundColor: '#B453091a', color: '#B45309' })
})

it('selects multiple rows, shows toolbar, and bulk-deletes', async () => {
  render(<ServantsPage />)
  await userEvent.click(screen.getByRole('button', { name: 'Table' }))
  const table = await screen.findByRole('table')
  expect(table).toBeInTheDocument()
  const rowCbs = screen.getAllByRole('checkbox', { name: 'Select' })
  expect(rowCbs).toHaveLength(3)
  await userEvent.click(rowCbs[0])
  await userEvent.click(rowCbs[1])
  expect(screen.getByText('Delete selected (2)')).toBeInTheDocument()
  await userEvent.click(screen.getByText('Delete selected (2)'))
  await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/users/bulk-delete', { ids: ['u1', 'u2'] }))
  await waitFor(() => expect(screen.queryByText('Delete selected (2)')).not.toBeInTheDocument())
})

it('exports selected servants to CSV', async () => {
  const exportServants = [
    {
      id: 'x1',
      email: 'joe@x.com',
      firstName: 'Joe',
      lastName: 'Rock "Roll"',
      gender: 'male',
      phone: '=formula',
      schoolId: 'school-1',
      isActive: true,
      userRoles: [{ role: { id: 'r1', name: 'group_leader', displayName: 'Group Leader' } }],
      metadata: { levelId: 'level-1', groupId: 'group-1', teachingSubjects: ['coptic_hymns'] },
    },
  ]
  mockGet.mockImplementation((path: string) => {
    if (path === '/servants') return Promise.resolve(exportServants)
    if (path === '/curriculum/levels') return Promise.resolve(levels)
    if (path === '/curriculum/subjects') return Promise.resolve(curriculumSubjects)
    if (path.startsWith('/users/schools/me')) return Promise.resolve({})
    return Promise.resolve([])
  })

  let capturedBlob: Blob | undefined
  const createURL = vi.fn((blob: Blob) => { capturedBlob = blob; return 'blob:x' })
  URL.createObjectURL = createURL as any
  URL.revokeObjectURL = vi.fn()
  let capturedDownload: string | undefined
  const clickSpy = vi.fn(function (this: HTMLAnchorElement) { capturedDownload = this.download })
  HTMLAnchorElement.prototype.click = clickSpy as any

  render(<ServantsPage />)
  await userEvent.click(screen.getByRole('button', { name: 'Table' }))
  await screen.findByRole('table')
  await userEvent.click(screen.getAllByRole('checkbox', { name: 'Select' })[0])
  const exportBtns = screen.getAllByText('Export')
  await userEvent.click(exportBtns[exportBtns.length - 1])

  expect(createURL).toHaveBeenCalled()
  expect(clickSpy).toHaveBeenCalled()
  expect(capturedDownload).toBe(`servants-selected-${new Date().toISOString().split('T')[0]}.csv`)

  const readBlobBuffer = (blob: Blob) => new Promise<ArrayBuffer>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as ArrayBuffer)
    r.onerror = () => reject(r.error)
    r.readAsArrayBuffer(blob)
  })
  const bytes = new Uint8Array(await readBlobBuffer(capturedBlob!))
  expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xEF, 0xBB, 0xBF])

  const csv = new TextDecoder().decode(bytes)
  const lines = csv.replace(/^\uFEFF/, '').split('\n')
  expect(lines[0]).toBe('"Name","Name (Ar)","Email","Phone","Gender","Role","Level","Group","Teaching Subjects","Church","School","Date Joined","Date of Birth"')
  expect(lines[1]).toBe('"Joe Rock ""Roll""","","joe@x.com","\'=formula","male","group_leader","Level 1","Group A","coptic_hymns","","","",""')
})

it('opens import modal and shows template download', async () => {
  render(<ServantsPage />)
  await userEvent.click(screen.getByText('Import'))
  expect(screen.getByText('Download template')).toBeInTheDocument()
})

it('imports valid rows sending the default password', async () => {
  render(<ServantsPage />)
  await userEvent.click(screen.getByText('Import'))
  const csv = 'FirstName,LastName,Email,Gender,Level,Group,TeachingSubjects\nMina,Gad,mina@x.com,male,Level 1,Group A,coptic_hymns'
  const file = new File([csv], 'servants.csv', { type: 'text/csv' })
  await userEvent.upload(screen.getByLabelText('CSV file'), file)
  await waitFor(() => expect(screen.getByText('Mina Gad')).toBeInTheDocument())
  await userEvent.click(within(screen.getByRole('dialog')).getByText('Import'))
  await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/users/bulk-import', expect.objectContaining({
    users: expect.arrayContaining([expect.objectContaining({
      password: 'Password123!',
      email: 'mina@x.com',
      metadata: expect.objectContaining({ levelId: 'level-1', groupId: 'group-1', teachingSubjects: ['coptic_hymns'] }),
    })]),
  }), expect.anything()))
})

it('uses a valid fallback email for CSV rows without an email', async () => {
  render(<ServantsPage />)
  await userEvent.click(screen.getByText('Import'))
  const csv = 'FirstName,LastName,Gender\nMina,Gad,male'
  const file = new File([csv], 'servants.csv', { type: 'text/csv' })
  await userEvent.upload(screen.getByLabelText('CSV file'), file)
  await waitFor(() => expect(screen.getByText('Mina Gad')).toBeInTheDocument())
  await userEvent.click(within(screen.getByRole('dialog')).getByText('Import'))
  await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/users/bulk-import', expect.objectContaining({
    users: expect.arrayContaining([expect.objectContaining({
      email: 'mina.gad@servant.example.com',
    })]),
  }), expect.anything()))
})

it('filters servants by gender', async () => {
  const withGender = servants.map((s, i) => ({ ...s, gender: i % 2 === 0 ? 'female' : 'male' }))
  mockGet.mockImplementation((path: string) => {
    if (path === '/servants') return Promise.resolve(withGender)
    return Promise.resolve([])
  })
  render(<ServantsPage />)
  await userEvent.click(screen.getByRole('button', { name: 'Table' }))
  const table = await screen.findByRole('table')
  const genderSelect = screen.getByLabelText('Filter by gender')
  await userEvent.selectOptions(genderSelect, 'female')
  expect(within(table).getAllByText('Female')).toHaveLength(2)
  expect(within(table).queryByText('Male')).not.toBeInTheDocument()
})

it('shows an alert with Retry when subjects fail to load, and reloads on Retry', async () => {
  const base = mockGet.getMockImplementation()!
  let failSubjects = true
  mockGet.mockImplementation((path: string, ...rest: any[]) => {
    if (path === '/curriculum/subjects' && failSubjects) return Promise.reject(new Error('boom'))
    return base(path, ...rest)
  })
  render(<ServantsPage />)
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Could not load grades and subjects')
  expect(alert).not.toHaveTextContent('boom')
  failSubjects = false
  await userEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
})
