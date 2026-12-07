'use client'
import { useState, useCallback } from 'react'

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
  status: Exclude<ServantMark, 'unmarked'>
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

  // Loads the server roster. The signed-in servant (`prefillUserId`) is ticked
  // present by default, but never overrides a status that is already saved.
  const initFromRoster = useCallback((list: RosterEntry[], prefillUserId?: string | null) => {
    const nextMarks = marksOf(list)
    let prefilled = false
    if (prefillUserId && nextMarks[prefillUserId] === 'unmarked') {
      nextMarks[prefillUserId] = 'present'
      prefilled = true
    }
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
  const markAllPresent = useCallback(() => {
    setMarks(m => Object.fromEntries(Object.keys(m).map(id => [id, 'present'])) as Record<string, ServantMark>)
    setAutoMarked(a => Object.fromEntries(Object.keys(a).map(id => [id, false])))
    setDirty(true)
  }, [])
  const addEntry = useCallback((e: RosterEntry) => {
    if (entries.some(x => x.servantId === e.servantId)) return
    setEntries(list => (list.some(x => x.servantId === e.servantId) ? list : [...list, e]))
    setMarks(m => ({ ...m, [e.servantId]: e.status ?? 'unmarked' }))
    setNotes(n => ({ ...n, [e.servantId]: e.note || '' }))
    setAutoMarked(a => ({ ...a, [e.servantId]: !!e.autoMarked }))
    if (e.status && e.status !== 'unmarked') setDirty(true)
  }, [entries])

  const isMarked = (id: string) => !!marks[id] && marks[id] !== 'unmarked'
  const unmarkedExpected = useCallback(() => entries.filter(e => e.expected && !isMarked(e.servantId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, marks])
  const markedCount = useCallback(() => Object.values(marks).filter(s => s && s !== 'unmarked').length, [marks])

  // Only marked servants are sent; the note rides along when non-empty.
  const buildPayload = useCallback((): ServantPayloadRow[] => entries
    .filter(e => isMarked(e.servantId))
    .map(e => {
      const note = (notes[e.servantId] ?? '').trim()
      return { servantId: e.servantId, status: marks[e.servantId] as ServantPayloadRow['status'], ...(note ? { note } : {}) }
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, marks, notes])

  return { entries, marks, notes, autoMarked, dirty, setDirty, initFromRoster, setStatus, setNote, markAllPresent, addEntry, unmarkedExpected, markedCount, buildPayload }
}
