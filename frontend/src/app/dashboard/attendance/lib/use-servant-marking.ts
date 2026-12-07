'use client'
import { useState, useCallback, useRef } from 'react'

export type ServantMark = 'present' | 'late' | 'absent' | 'excused' | 'unmarked'

/** Mirrors the backend `RosterEntry` returned as `servantRoster` by `GET /attendance/sessions/:id`. */
export interface RosterEntry {
  servantId: string
  firstName: string
  lastName: string
  firstNameAr?: string | null
  lastNameAr?: string | null
  status: ServantMark
  note?: string | null
  autoMarked?: boolean
  expected: boolean
}

export interface ServantPayloadRow {
  servantId: string
  /** `unmarked` tells the server to delete a previously saved row the user has un-marked. */
  status: ServantMark
  note?: string
}

const marksOf = (list: RosterEntry[]) => Object.fromEntries(list.map(e => [e.servantId, e.status ?? 'unmarked'])) as Record<string, ServantMark>
const notesOf = (list: RosterEntry[]) => Object.fromEntries(list.map(e => [e.servantId, e.note || '']))
const autoOf = (list: RosterEntry[]) => Object.fromEntries(list.map(e => [e.servantId, !!e.autoMarked]))

export function useServantMarking(initial: RosterEntry[] = []) {
  const [entries, setEntries] = useState<RosterEntry[]>(initial)
  const [marks, setMarks] = useState<Record<string, ServantMark>>(() => marksOf(initial))
  const [notes, setNotes] = useState<Record<string, string>>(() => notesOf(initial))
  const [autoMarked, setAutoMarked] = useState<Record<string, boolean>>(() => autoOf(initial))
  const [dirty, setDirty] = useState(false)
  // Statuses as last loaded from the server: a saved row that is later un-marked
  // is sent as an explicit `unmarked` so the undo persists (mirrors use-marking-state).
  const baseline = useRef<Record<string, ServantMark>>(marksOf(initial))

  // Loads the server roster. The signed-in servant (`prefillUserId`) is ticked
  // present by default, but never overrides a status that is already saved.
  const initFromRoster = useCallback((list: RosterEntry[], prefillUserId?: string | null) => {
    const nextMarks = marksOf(list)
    let prefilled = false
    if (prefillUserId && nextMarks[prefillUserId] === 'unmarked') {
      nextMarks[prefillUserId] = 'present'
      prefilled = true
    }
    baseline.current = marksOf(list)
    setEntries(list)
    setMarks(nextMarks)
    setNotes(notesOf(list))
    setAutoMarked(autoOf(list))
    setDirty(prefilled)
  }, [])

  const setStatus = useCallback((id: string, s: ServantMark) => {
    setMarks(m => ({ ...m, [id]: m[id] === s ? 'unmarked' : s }))
    setAutoMarked(a => ({ ...a, [id]: false }))
    setDirty(true)
  }, [])
  const setNote = useCallback((id: string, n: string) => { setNotes(m => ({ ...m, [id]: n })); setDirty(true) }, [])
  // Only fills the gaps: saved late/absent/excused rows are left alone.
  const markAllPresent = useCallback(() => {
    const ids = Object.keys(marks).filter(id => !marks[id] || marks[id] === 'unmarked')
    if (ids.length === 0) return
    setMarks(m => ({ ...m, ...Object.fromEntries(ids.map(id => [id, 'present'])) }))
    setAutoMarked(a => ({ ...a, ...Object.fromEntries(ids.map(id => [id, false])) }))
    setDirty(true)
  }, [marks])
  // Idempotent: a duplicate (even in the same tick) never resets an existing entry.
  const addEntry = useCallback((e: RosterEntry) => {
    const id = e.servantId
    setEntries(list => (list.some(x => x.servantId === id) ? list : [...list, e]))
    setMarks(m => (id in m ? m : { ...m, [id]: e.status ?? 'unmarked' }))
    setNotes(n => (id in n ? n : { ...n, [id]: e.note || '' }))
    setAutoMarked(a => (id in a ? a : { ...a, [id]: !!e.autoMarked }))
    baseline.current[id] ??= e.status ?? 'unmarked'
    if (e.status && e.status !== 'unmarked') setDirty(true)
  }, [])

  const isMarked = (id: string) => !!marks[id] && marks[id] !== 'unmarked'
  const unmarkedExpected = useCallback(() => entries.filter(e => e.expected && !isMarked(e.servantId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, marks])
  const markedCount = useCallback(() => Object.values(marks).filter(s => s && s !== 'unmarked').length, [marks])

  // Marked servants are sent with their note; a saved row that is now unmarked is
  // sent as `unmarked` (no note) so the server deletes it. Never-marked rows are skipped.
  const buildPayload = useCallback((): ServantPayloadRow[] => entries
    .filter(e => isMarked(e.servantId) || (baseline.current[e.servantId] && baseline.current[e.servantId] !== 'unmarked'))
    .map(e => {
      if (!isMarked(e.servantId)) return { servantId: e.servantId, status: 'unmarked' as const }
      const note = (notes[e.servantId] ?? '').trim()
      return { servantId: e.servantId, status: marks[e.servantId], ...(note ? { note } : {}) }
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, marks, notes])

  return { entries, marks, notes, autoMarked, dirty, setDirty, initFromRoster, setStatus, setNote, markAllPresent, addEntry, unmarkedExpected, markedCount, buildPayload }
}
