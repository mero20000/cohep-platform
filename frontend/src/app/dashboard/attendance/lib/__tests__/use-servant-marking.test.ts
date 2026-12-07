import { describe, it, expect } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useServantMarking, type RosterEntry } from '../use-servant-marking'

const entry = (id: string, over: Partial<RosterEntry> = {}): RosterEntry => ({
  servantId: id,
  firstName: `First${id}`,
  lastName: `Last${id}`,
  firstNameAr: null,
  lastNameAr: null,
  status: 'unmarked',
  note: null,
  autoMarked: false,
  expected: true,
  ...over,
})

describe('useServantMarking', () => {
  it('initFromRoster prefills only the given user and only when unmarked', () => {
    const { result } = renderHook(() => useServantMarking())
    act(() => result.current.initFromRoster([entry('a'), entry('b'), entry('c', { status: 'absent' })], 'a'))
    expect(result.current.marks).toEqual({ a: 'present', b: 'unmarked', c: 'absent' })
    // The prefill is only a default: it must not make the page dirty (that would autosave and start a session).
    expect(result.current.dirty).toBe(false)

    act(() => result.current.initFromRoster([entry('a', { status: 'late' }), entry('b')], 'a'))
    expect(result.current.marks).toEqual({ a: 'late', b: 'unmarked' })
    expect(result.current.dirty).toBe(false)

    act(() => result.current.initFromRoster([entry('a'), entry('b')], null))
    expect(result.current.marks).toEqual({ a: 'unmarked', b: 'unmarked' })
    expect(result.current.dirty).toBe(false)
  })

  it('a prefilled row is still sent with the next payload, and the first real edit makes the hook dirty', () => {
    const { result } = renderHook(() => useServantMarking())
    act(() => result.current.initFromRoster([entry('a'), entry('b')], 'a'))
    expect(result.current.dirty).toBe(false)
    expect(result.current.buildPayload()).toEqual([{ servantId: 'a', status: 'present' }])

    act(() => result.current.setStatus('b', 'late'))
    expect(result.current.dirty).toBe(true)
    expect(result.current.buildPayload()).toEqual([{ servantId: 'a', status: 'present' }, { servantId: 'b', status: 'late' }])
  })

  it('setStatus toggles back to unmarked', () => {
    const { result } = renderHook(() => useServantMarking([entry('a')]))
    act(() => result.current.setStatus('a', 'late'))
    expect(result.current.marks.a).toBe('late')
    expect(result.current.dirty).toBe(true)
    act(() => result.current.setStatus('a', 'late'))
    expect(result.current.marks.a).toBe('unmarked')
  })

  it('manual status clears autoMarked', () => {
    const { result } = renderHook(() => useServantMarking([entry('a', { status: 'present', autoMarked: true })]))
    expect(result.current.autoMarked.a).toBe(true)
    act(() => result.current.setStatus('a', 'absent'))
    expect(result.current.autoMarked.a).toBe(false)
  })

  it('buildPayload skips unmarked and includes note', () => {
    const { result } = renderHook(() => useServantMarking([entry('a'), entry('b'), entry('c')]))
    act(() => {
      result.current.setStatus('a', 'present')
      result.current.setStatus('b', 'excused')
      result.current.setNote('b', 'sick')
      result.current.setNote('c', 'ignored, c is unmarked')
    })
    expect(result.current.buildPayload()).toEqual([
      { servantId: 'a', status: 'present' },
      { servantId: 'b', status: 'excused', note: 'sick' },
    ])
    expect(result.current.markedCount()).toBe(2)
  })

  it('unmarkedExpected excludes added (non-expected) entries', () => {
    const { result } = renderHook(() => useServantMarking([entry('a'), entry('b', { status: 'present' })]))
    act(() => result.current.addEntry(entry('x', { expected: false })))
    expect(result.current.entries.map((e) => e.servantId)).toEqual(['a', 'b', 'x'])
    expect(result.current.unmarkedExpected().map((e) => e.servantId)).toEqual(['a'])
  })

  it('markAllPresent marks every entry', () => {
    const { result } = renderHook(() =>
      useServantMarking([entry('a'), entry('b'), entry('x', { expected: false })]),
    )
    act(() => result.current.markAllPresent())
    expect(result.current.marks).toEqual({ a: 'present', b: 'present', x: 'present' })
    expect(result.current.dirty).toBe(true)
  })

  it('buildPayload sends explicit unmarked for a saved row that was un-marked', () => {
    const { result } = renderHook(() =>
      useServantMarking([entry('a', { status: 'present' }), entry('b', { status: 'absent', autoMarked: true, note: 'x' }), entry('c')]),
    )
    act(() => {
      result.current.setStatus('a', 'present') // toggle off
      result.current.setStatus('b', 'absent') // toggle off the auto-absent row
    })
    expect(result.current.buildPayload()).toEqual([
      { servantId: 'a', status: 'unmarked' },
      { servantId: 'b', status: 'unmarked' },
    ])
  })

  it('buildPayload still skips never-marked rows', () => {
    const { result } = renderHook(() => useServantMarking([entry('a'), entry('b')]))
    act(() => { result.current.setStatus('a', 'late'); result.current.setStatus('a', 'late') })
    expect(result.current.buildPayload()).toEqual([])
  })

  it('buildPayload baseline follows initFromRoster', () => {
    const { result } = renderHook(() => useServantMarking([entry('a', { status: 'late' })]))
    act(() => result.current.initFromRoster([entry('a')], null))
    expect(result.current.buildPayload()).toEqual([])
  })

  it('markAllPresent leaves already-marked rows alone', () => {
    const { result } = renderHook(() =>
      useServantMarking([entry('a'), entry('b', { status: 'absent' }), entry('c', { status: 'excused' }), entry('d', { status: 'late' })]),
    )
    act(() => result.current.markAllPresent())
    expect(result.current.marks).toEqual({ a: 'present', b: 'absent', c: 'excused', d: 'late' })
  })

  it('markAllPresent clears autoMarked for the rows it changes only', () => {
    const { result } = renderHook(() =>
      useServantMarking([entry('a'), entry('b', { status: 'absent', autoMarked: true })]),
    )
    act(() => result.current.markAllPresent())
    expect(result.current.autoMarked).toEqual({ a: false, b: true })
  })

  it('addEntry ignores a duplicate and does not reset its mark', () => {
    const { result } = renderHook(() => useServantMarking([entry('a')]))
    const addEntryBefore = result.current.addEntry
    act(() => {
      result.current.addEntry(entry('x', { expected: false }))
      result.current.addEntry(entry('x', { expected: false }))
    })
    act(() => result.current.setStatus('x', 'late'))
    act(() => {
      result.current.addEntry(entry('x', { expected: false }))
      result.current.addEntry(entry('a'))
    })
    expect(result.current.entries.map((e) => e.servantId)).toEqual(['a', 'x'])
    expect(result.current.marks.x).toBe('late')
    expect(result.current.addEntry).toBe(addEntryBefore)
  })

  it('buildPayload omits unchanged saved rows including auto-absent', () => {
    const { result } = renderHook(() =>
      useServantMarking([
        entry('a', { status: 'present' }),
        entry('b', { status: 'absent', autoMarked: true }),
        entry('c', { status: 'late', note: 'traffic' }),
      ]),
    )
    expect(result.current.buildPayload()).toEqual([])
    // toggling away and back to the loaded value compares equal to the baseline
    act(() => { result.current.setStatus('b', 'present'); result.current.setStatus('b', 'absent') })
    expect(result.current.buildPayload()).toEqual([])
  })

  it('buildPayload sends a changed status or a changed note on a saved row', () => {
    const { result } = renderHook(() =>
      useServantMarking([entry('a', { status: 'present' }), entry('b', { status: 'late', note: 'traffic' }), entry('c', { status: 'absent', autoMarked: true })]),
    )
    act(() => {
      result.current.setStatus('a', 'excused')
      result.current.setNote('b', 'traffic jam')
    })
    expect(result.current.buildPayload()).toEqual([
      { servantId: 'a', status: 'excused' },
      { servantId: 'b', status: 'late', note: 'traffic jam' },
    ])
  })

  it('buildPayload sends a never-saved marked row', () => {
    const { result } = renderHook(() => useServantMarking([entry('a'), entry('b', { status: 'present' })]))
    act(() => { result.current.setStatus('a', 'present'); result.current.addEntry(entry('x', { expected: false })) })
    act(() => result.current.setStatus('x', 'late'))
    expect(result.current.buildPayload()).toEqual([
      { servantId: 'a', status: 'present' },
      { servantId: 'x', status: 'late' },
    ])
  })

  it('buildPayload sends note:null when a saved note is cleared', () => {
    const { result } = renderHook(() =>
      useServantMarking([entry('a', { status: 'late', note: 'traffic' }), entry('b', { status: 'late', note: 'x' })]),
    )
    act(() => { result.current.setNote('a', ''); result.current.setNote('b', '   ') })
    expect(result.current.buildPayload()).toEqual([
      { servantId: 'a', status: 'late', note: null },
      { servantId: 'b', status: 'late', note: null },
    ])
    // a never-saved row with an empty note still omits the key
    act(() => result.current.setStatus('a', 'late')) // un-mark a
    act(() => result.current.setStatus('a', 'late')) // re-mark a, note still empty
    expect(result.current.buildPayload()[0]).toEqual({ servantId: 'a', status: 'late', note: null })
  })
})
