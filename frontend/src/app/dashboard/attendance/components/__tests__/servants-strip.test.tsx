import { useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'

const mockGet = vi.fn()
vi.mock('@/lib/http-client', () => ({ http: { get: (...a: any[]) => mockGet(...a) } }))
vi.mock('@/lib/use-language', () => ({ useLanguage: () => 'en' }))

import { ServantsStrip } from '../servants-strip'
import type { RosterEntry, ServantMark } from '../../lib/use-servant-marking'

const entry = (id: string, first: string, over: Partial<RosterEntry> = {}): RosterEntry => ({
  servantId: id, firstName: first, lastName: 'Smith', firstNameAr: null, lastNameAr: null,
  status: 'unmarked', note: null, autoMarked: false, expected: true, ...over,
})

function setup(over: Record<string, any> = {}) {
  const entries: RosterEntry[] = over.entries ?? [entry('a', 'Mina'), entry('b', 'Mary')]
  const props = {
    entries,
    marks: Object.fromEntries(entries.map((e) => [e.servantId, e.status])) as Record<string, ServantMark>,
    notes: {} as Record<string, string>,
    autoMarked: {} as Record<string, boolean>,
    readOnly: false,
    lang: 'en' as 'en' | 'ar',
    onSet: vi.fn(), onNote: vi.fn(), onAllPresent: vi.fn(), onAdd: vi.fn(),
    ...over,
  }
  render(<ServantsStrip {...props} />)
  return props
}

beforeEach(() => mockGet.mockReset())
afterEach(() => vi.useRealTimers())

describe('ServantsStrip', () => {
  it('renders one 44px chip per servant with text status', () => {
    setup({ marks: { a: 'late', b: 'unmarked' } })
    expect(screen.getByText('Servants (2)')).toBeInTheDocument()
    const chip = screen.getByRole('button', { name: /^Mina Smith/ })
    expect(chip.className).toMatch(/min-h-\[44px\]/)
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    expect(within(chip).getByText('Late')).toBeInTheDocument()
    const other = screen.getByRole('button', { name: /^Mary Smith/ })
    expect(other).toHaveAttribute('aria-pressed', 'false')
    expect(within(other).getByText('Not marked')).toBeInTheDocument()
  })

  it('shows an auto tag on auto-marked chips', () => {
    setup({ marks: { a: 'present', b: 'unmarked' }, autoMarked: { a: true } })
    expect(screen.getByText('auto')).toBeInTheDocument()
  })

  it("tap calls onSet(id,'present')", () => {
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: /^Mina Smith/ }))
    expect(p.onSet).toHaveBeenCalledWith('a', 'present')
  })

  it("caret opens Late/Absent/Excused and picking Absent calls onSet(id,'absent')", () => {
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: /More options - Mina Smith/ }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAccessibleName(/Mina Smith/)
    expect(within(dialog).getByRole('button', { name: 'Late' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Excused' })).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Absent' }))
    expect(p.onSet).toHaveBeenCalledWith('a', 'absent')
  })

  it('caret dialog note field calls onNote and Escape closes the dialog', async () => {
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: /More options - Mina Smith/ }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'sick' } })
    expect(p.onNote).toHaveBeenCalledWith('a', 'sick')
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('collapses when all expected are marked and expands on tap', () => {
    setup({ marks: { a: 'present', b: 'late' } })
    expect(screen.queryByRole('button', { name: /^Mina Smith/ })).not.toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: /Servants 2\/2/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: /^Mina Smith/ })).toBeInTheDocument()
  })

  it('readOnly renders no buttons', () => {
    setup({ readOnly: true, marks: { a: 'present', b: 'absent' } })
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.getByText('Present')).toBeInTheDocument()
    expect(screen.getByText('Absent')).toBeInTheDocument()
  })

  it('Arabic labels render when lang is ar', () => {
    setup({
      lang: 'ar',
      entries: [entry('a', 'Mina', { firstNameAr: 'مينا', lastNameAr: 'سمعان' }), entry('b', 'Mary')],
      marks: { a: 'late', b: 'unmarked' },
    })
    expect(screen.getByText('الخدام (2)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^مينا سمعان/ })).toBeInTheDocument()
    expect(screen.getByText('متأخر')).toBeInTheDocument()
    expect(screen.getByText('الجميع حاضر')).toBeInTheDocument()
  })

  it('All present calls onAllPresent', () => {
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: 'All present' }))
    expect(p.onAllPresent).toHaveBeenCalled()
  })

  it('+ Add searches (debounced 300ms) and calls onAdd with expected false', async () => {
    vi.useFakeTimers()
    mockGet.mockResolvedValue([{ id: 'z', name: 'Peter Paul Jones' }])
    const p = setup()
    fireEvent.click(screen.getByRole('button', { name: '+ Add' }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Pet' } })
    expect(mockGet).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(299) })
    expect(mockGet).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(mockGet).toHaveBeenCalledWith('/attendance/servants/roster-search?q=Pet')
    fireEvent.click(screen.getByRole('button', { name: 'Peter Paul Jones' }))
    expect(p.onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ servantId: 'z', firstName: 'Peter', lastName: 'Paul Jones', expected: false, status: 'unmarked' }),
    )
  })

  it('shows "No servants found" when every result is already listed', async () => {
    vi.useFakeTimers()
    mockGet.mockResolvedValue([{ id: 'a', name: 'Mina Smith' }])
    setup()
    fireEvent.click(screen.getByRole('button', { name: '+ Add' }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Min' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    expect(screen.getByText('No servants found')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mina Smith' })).not.toBeInTheDocument()
  })

  it('shows a minimum-characters hint under the search input until 2 characters are typed', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: '+ Add' }))
    expect(screen.getByText('Type at least 2 characters')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Pe' } })
    expect(screen.queryByText('Type at least 2 characters')).not.toBeInTheDocument()
  })

  it('never renders 0/0 and still shows the chips when no servant is expected', () => {
    setup({ entries: [entry('x', 'Zed', { expected: false })] })
    expect(screen.queryByText(/0\/0/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Zed Smith/ })).toBeInTheDocument()
  })

  it('moves focus to the collapsed toggle when marking from the dialog collapses the strip', async () => {
    function Harness() {
      const [marks, setMarks] = useState<Record<string, ServantMark>>({ a: 'present', b: 'unmarked' })
      return (
        <ServantsStrip entries={[entry('a', 'Mina'), entry('b', 'Mary')]} marks={marks} notes={{}} autoMarked={{}} lang="en"
          onSet={(id, s) => setMarks(m => ({ ...m, [id]: s }))} onNote={() => {}} onAllPresent={() => {}} onAdd={() => {}} />
      )
    }
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: /More options - Mary Smith/ }))
    const absent = within(screen.getByRole('dialog')).getByRole('button', { name: 'Absent' })
    absent.focus()
    await act(async () => { fireEvent.click(absent) })
    const toggle = screen.getByRole('button', { name: /Servants 2\/2/ })
    expect(document.activeElement).toBe(toggle)
    // expanding again must not reopen the dialog
    fireEvent.click(toggle)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('uses the Arabic name from roster-search results and passes it to onAdd', async () => {
    vi.useFakeTimers()
    mockGet.mockResolvedValue([
      { id: 'z', name: 'Peter Jones', firstName: 'Peter', lastName: 'Jones', firstNameAr: 'بطرس', lastNameAr: 'جونز' },
      { id: 'y', name: 'Paul Lee', firstName: 'Paul', lastName: 'Lee', firstNameAr: null, lastNameAr: null },
    ])
    const p = setup({ lang: 'ar' })
    fireEvent.click(screen.getByRole('button', { name: '+ إضافة' }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Pe' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(300) })
    expect(screen.getByRole('button', { name: 'Paul Lee' })).toBeInTheDocument() // no Arabic name: falls back to English
    fireEvent.click(screen.getByRole('button', { name: 'بطرس جونز' }))
    expect(p.onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ servantId: 'z', firstName: 'Peter', lastName: 'Jones', firstNameAr: 'بطرس', lastNameAr: 'جونز', expected: false, status: 'unmarked' }),
    )
  })
})
