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
  /** `null` clears a saved note; omitted leaves it untouched. */
  note?: string | null
}

const marksOf = (list: RosterEntry[]) => Object.fromEntries(list.map(e => [e.servantId, e.status ?? 'unmarked'])) as Record<string, ServantMark>
const notesOf = (list: RosterEntry[]) => Object.fromEntries(list.map(e => [e.servantId, e.note || '']))
const baselineOf = (list: RosterEntry[]) => Object.fromEntries(list.map(e => [e.servantId, { status: (e.status ?? 'unmarked') as ServantMark, note: (e.note || '').trim() }])) as Record<string, { status: ServantMark; note: string }>
const autoOf = (list: RosterEntry[]) => Object.fromEntries(list.map(e => [e.servantId, !!e.autoMarked]))

export function useServantMarking(initial: RosterEntry[] = []) {
  const [entries, setEntries] = useState<RosterEntry[]>(initial)
  const [marks, setMarks] = useState<Record<string, ServantMark>>(() => marksOf(initial))
  const [notes, setNotes] = useState<Record<string, string>>(() => notesOf(initial))
  const [autoMarked, setAutoMarked] = useState<Record<string, boolean>>(() => autoOf(initial))
  const [dirty, setDirty] = useState(false)
  // Status and note as last loaded from the server. A saved row that is later un-marked is sent
  // as an explicit `unmarked` so the undo persists (mirrors use-marking-state), and a saved row
  // that is unchanged is not sent at all: the server would otherwise turn it into a manual row
  // and drop its auto tag.
  const baseline = useRef(baselineOf(initial))

  // Loads the server roster. The signed-in servant (`prefillUserId`) is ticked
  // present by default, but never overrides a status that is already saved.
  const initFromRoster = useCallback((list: RosterEntry[], prefillUserId?: string | null) => {
    const nextMarks = marksOf(list)
    if (prefillUserId && nextMarks[prefillUserId] === 'unmarked') {
      nextMarks[prefillUserId] = 'present'
    }
    baseline.current = baselineOf(list)
    setEntries(list)
    setMarks(nextMarks)
    setNotes(notesOf(list))
    setAutoMarked(autoOf(list))
    // The prefill is only a default shown to the user: it is not an edit, so it must not mark the page
    // dirty (a dirty page autosaves, and a save would start a scheduled class). It still goes out with
    // the next real save, because buildPayload diffs against the server baseline.
    setDirty(false)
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
    baseline.current[id] ??= { status: e.status ?? 'unmarked', note: (e.note || '').trim() }
    if (e.status && e.status !== 'unmarked') setDirty(true)
  }, [])

  const isMarked = (id: string) => !!marks[id] && marks[id] !== 'unmarked'
  const unmarkedExpected = useCallback(() => entries.filter(e => e.expected && !isMarked(e.servantId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, marks])
  const markedCount = useCallback(() => Object.values(marks).filter(s => s && s !== 'unmarked').length, [marks])

  // Only rows that differ from what the server holds are sent: new marks, changed status or
  // note, and saved rows that were un-marked (explicit `unmarked`, no note).
  const buildPayload = useCallback((): ServantPayloadRow[] => entries.flatMap((e): ServantPayloadRow[] => {
    const id = e.servantId
    const base = baseline.current[id] ?? { status: 'unmarked' as ServantMark, note: '' }
    if (!isMarked(id)) return base.status !== 'unmarked' ? [{ servantId: id, status: 'unmarked' }] : []
    const note = (notes[id] ?? '').trim()
    if (marks[id] === base.status && note === base.note) return []
    // A saved note that was emptied is sent as an explicit null so the server clears it.
    const noteField = note ? { note } : base.note ? { note: null } : {}
    return [{ servantId: id, status: marks[id], ...noteField }]
  }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, marks, notes])

  return { entries, marks, notes, autoMarked, dirty, setDirty, initFromRoster, setStatus, setNote, markAllPresent, addEntry, unmarkedExpected, markedCount, buildPayload }
}
