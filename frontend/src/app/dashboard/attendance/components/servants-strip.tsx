'use client'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Circle, Plus, Search, Check } from 'lucide-react'
import { http } from '@/lib/http-client'
import { Modal } from '@/components/ui/modal'
import { ITEMS } from './status-segment'
import type { RosterEntry, ServantMark } from '../lib/use-servant-marking'

type Lang = 'en' | 'ar'

interface ServantsStripProps {
  entries: RosterEntry[]
  marks: Record<string, ServantMark>
  notes: Record<string, string>
  autoMarked: Record<string, boolean>
  readOnly?: boolean
  lang: Lang
  onSet: (id: string, status: ServantMark) => void
  onNote: (id: string, note: string) => void
  onAllPresent: () => void
  onAdd: (entry: RosterEntry) => void
}

const SEARCH_MIN_CHARS = 2 // backend returns nothing below this

const T = {
  en: {
    servants: 'Servants', notMarked: 'Not marked', auto: 'auto', allPresent: 'All present', add: '+ Add',
    options: 'More options', note: 'Note', notePlaceholder: 'Optional note', done: 'Done',
    searchLabel: 'Search servants by name', searchPlaceholder: 'Search servants by name', searching: 'Searching…',
    noResults: 'No servants found', searchFailed: 'Search failed. Try again.', minChars: `Type at least ${SEARCH_MIN_CHARS} characters`, closeSearch: 'Close',
  },
  ar: {
    servants: 'الخدام', notMarked: 'لم يُسجَّل', auto: 'تلقائي', allPresent: 'الجميع حاضر', add: '+ إضافة',
    options: 'خيارات أخرى', note: 'ملاحظة', notePlaceholder: 'ملاحظة اختيارية', done: 'تم',
    searchLabel: 'ابحث عن خادم بالاسم', searchPlaceholder: 'ابحث عن خادم بالاسم', searching: 'جارٍ البحث…',
    noResults: 'لا يوجد خدام', searchFailed: 'فشل البحث. حاول مرة أخرى.', minChars: `اكتب ${SEARCH_MIN_CHARS} أحرف على الأقل`, closeSearch: 'إغلاق',
  },
} as const

const CHOICES = ['late', 'absent', 'excused'] as const
const ICONS = Object.fromEntries(ITEMS.map(i => [i.key, i]))

interface SearchRow { id: string; name: string; firstName?: string | null; lastName?: string | null; firstNameAr?: string | null; lastNameAr?: string | null }

/** Search rows carry first/last names; older responses only had a single display `name`, so fall back to splitting it. */
function rowToEntry(row: SearchRow): RosterEntry {
  const name = (row.name ?? '').trim()
  const space = name.indexOf(' ')
  return {
    servantId: row.id,
    firstName: row.firstName ?? (space === -1 ? name : name.slice(0, space)),
    lastName: row.lastName ?? (space === -1 ? '' : name.slice(space + 1).trim()),
    firstNameAr: row.firstNameAr ?? null,
    lastNameAr: row.lastNameAr ?? null,
    status: 'unmarked',
    note: null,
    autoMarked: false,
    expected: false,
  }
}

export function servantName(e: RosterEntry, lang: Lang): string {
  const en = `${e.firstName} ${e.lastName}`.trim()
  const ar = e.firstNameAr && e.lastNameAr ? `${e.firstNameAr} ${e.lastNameAr}` : ''
  return lang === 'ar' ? ar || en : en || ar
}

function statusLabel(s: ServantMark, lang: Lang): string {
  const item = ICONS[s]
  return item ? (lang === 'ar' ? item.ar : item.en) : T[lang].notMarked
}

export function ServantsStrip({ entries, marks, notes, autoMarked, readOnly = false, lang, onSet, onNote, onAllPresent, onAdd }: ServantsStripProps) {
  const t = T[lang]
  const [expanded, setExpanded] = useState(false)
  const [optionsId, setOptionsId] = useState<string | null>(null)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchRow[]>([])
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const requestSeq = useRef(0)
  const sectionRef = useRef<HTMLElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  // Set when a mark is made from inside the strip, so that if it collapses the
  // strip the focus lands on the collapsed toggle instead of vanishing with the chip.
  const refocusToggle = useRef(false)

  const statusOf = (id: string): ServantMark => marks[id] ?? 'unmarked'
  const expectedEntries = entries.filter(e => e.expected)
  const markedExpected = expectedEntries.filter(e => statusOf(e.servantId) !== 'unmarked').length
  const allExpectedMarked = expectedEntries.length > 0 && markedExpected === expectedEntries.length
  const collapsed = !readOnly && allExpectedMarked && !expanded

  const hadFocusInside = () => !!sectionRef.current?.contains(document.activeElement)
  const set = (id: string, status: ServantMark) => { refocusToggle.current = hadFocusInside(); onSet(id, status) }
  const setAll = () => { refocusToggle.current = hadFocusInside(); onAllPresent() }

  useEffect(() => {
    if (collapsed) setOptionsOpen(false) // do not reopen the dialog when the strip is expanded again
  }, [collapsed])
  // Runs after every render so the flag is consumed by the render the mark caused.
  useEffect(() => {
    if (collapsed && refocusToggle.current) toggleRef.current?.focus()
    refocusToggle.current = false
  })

  // Debounced name search. A sequence number drops responses that arrive late.
  useEffect(() => {
    const q = query.trim()
    if (!adding || q.length < SEARCH_MIN_CHARS) {
      requestSeq.current++
      setResults([])
      setSearchState('idle')
      return
    }
    const seq = ++requestSeq.current
    const timer = setTimeout(async () => {
      setSearchState('loading')
      try {
        const rows = await http.get<SearchRow[]>(`/attendance/servants/roster-search?q=${encodeURIComponent(q)}`)
        if (seq !== requestSeq.current) return
        setResults(Array.isArray(rows) ? rows : [])
        setSearchState('done')
      } catch {
        if (seq !== requestSeq.current) return
        setResults([])
        setSearchState('error')
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [query, adding])

  const closeSearch = () => { setAdding(false); setQuery('') }

  const pick = (row: SearchRow) => {
    onAdd(rowToEntry(row))
    closeSearch()
  }

  const openOptions = (id: string) => { setOptionsId(id); setOptionsOpen(true) }
  const optionsEntry = entries.find(e => e.servantId === optionsId)

  const available = results.filter(r => !entries.some(e => e.servantId === r.id))
  const heading = `${t.servants} (${entries.length})`

  if (readOnly) {
    return (
      <section aria-label={t.servants} className="rounded-xl border border-gray-200 bg-white p-3">
        <h3 className="mb-2 text-sm font-semibold text-gray-900">{heading}</h3>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {entries.map(e => {
            const s = statusOf(e.servantId)
            const item = ICONS[s]
            return (
              <li key={e.servantId} className={`flex min-h-[44px] items-center gap-2 rounded-lg px-3 py-2 text-sm ${item ? item.active : 'bg-gray-50 text-gray-600'}`}>
                <span className="min-w-0 flex-1 truncate font-medium">{servantName(e, lang)}</span>
                <span>{statusLabel(s, lang)}</span>
                {autoMarked[e.servantId] && <span className="rounded bg-white/70 px-1.5 text-xs">{t.auto}</span>}
              </li>
            )
          })}
        </ul>
      </section>
    )
  }

  if (collapsed) {
    return (
      <button ref={toggleRef} type="button" aria-expanded={false} onClick={() => setExpanded(true)}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-start text-sm font-semibold text-green-800 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-1">
        <span>{`${t.servants} ${markedExpected}/${expectedEntries.length} ✓`}</span>
        <ChevronDown className="h-5 w-5 shrink-0" aria-hidden="true" />
      </button>
    )
  }

  return (
    <section ref={sectionRef} aria-label={t.servants} className="rounded-xl border border-gray-200 bg-white p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-900">{heading}</h3>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={setAll}
            className="min-h-[44px] rounded-lg bg-green-100 px-3 text-sm font-medium text-green-700 hover:bg-green-200 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-1">
            {t.allPresent}
          </button>
          <button type="button" onClick={() => (adding ? closeSearch() : setAdding(true))} aria-expanded={adding}
            className="min-h-[44px] rounded-lg bg-gray-100 px-3 text-sm font-medium text-gray-700 hover:bg-gray-200 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-1">
            {t.add}
          </button>
        </div>
      </div>

      {adding && (
        <div className="mb-3 rounded-lg border border-gray-200 bg-gray-50 p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
            <input type="search" autoFocus value={query} onChange={e => setQuery(e.target.value)}
              aria-label={t.searchLabel} placeholder={t.searchPlaceholder}
              className="min-h-[44px] w-full rounded-lg border border-gray-300 bg-white ps-9 pe-3 text-base focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500" />
          </div>
          <div aria-live="polite" className="mt-2">
            {query.trim().length < SEARCH_MIN_CHARS && <p className="px-1 text-sm text-gray-500">{t.minChars}</p>}
            {searchState === 'loading' && <p className="px-1 text-sm text-gray-500">{t.searching}</p>}
            {searchState === 'error' && <p className="px-1 text-sm text-red-600">{t.searchFailed}</p>}
            {searchState === 'done' && available.length === 0 && <p className="px-1 text-sm text-gray-500">{t.noResults}</p>}
            {available.length > 0 && (
              <ul className="grid grid-cols-1 gap-1">
                {available.map(r => (
                  <li key={r.id}>
                    <button type="button" onClick={() => pick(r)}
                      className="flex min-h-[44px] w-full items-center gap-2 rounded-lg bg-white px-3 text-start text-sm text-gray-900 hover:bg-gray-100 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500">
                      <Plus className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
                      {servantName(rowToEntry(r), lang)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {entries.map(e => {
          const id = e.servantId
          const s = statusOf(id)
          const item = ICONS[s]
          const Icon = item?.Icon ?? Circle
          const name = servantName(e, lang)
          return (
            <li key={id} className="flex min-w-0 items-stretch gap-1">
              <button type="button" aria-pressed={s !== 'unmarked'} onClick={() => set(id, 'present')}
                className={`flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-s-lg px-3 py-2 text-start text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-1 ${item ? item.active : 'bg-gray-50 text-gray-600 hover:bg-gray-100'}`}>
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{name}</span>
                  <span className="block text-xs">{statusLabel(s, lang)}</span>
                </span>
                {autoMarked[id] && <span className="shrink-0 rounded bg-white/70 px-1.5 py-0.5 text-xs">{t.auto}</span>}
              </button>
              <button type="button" aria-label={`${t.options} - ${name}`} aria-haspopup="dialog" onClick={() => openOptions(id)}
                className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-e-lg transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-1 ${item ? item.active : 'bg-gray-50 text-gray-600 hover:bg-gray-100'}`}>
                <ChevronDown className="h-5 w-5" aria-hidden="true" />
              </button>
            </li>
          )
        })}
      </ul>

      <Modal open={optionsOpen && !!optionsEntry} onClose={() => setOptionsOpen(false)} size="sm"
        title={optionsEntry ? servantName(optionsEntry, lang) : undefined}>
        {optionsEntry && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2">
              {CHOICES.map(key => {
                const item = ICONS[key]
                const pressed = statusOf(optionsEntry.servantId) === key
                return (
                  <button key={key} type="button" aria-pressed={pressed}
                    onClick={() => { set(optionsEntry.servantId, key); setOptionsOpen(false) }}
                    className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-2 text-xs font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-1 ${pressed ? item.active : 'bg-gray-50 text-gray-600 hover:bg-gray-100'}`}>
                    <item.Icon className="h-5 w-5" aria-hidden="true" />
                    {lang === 'ar' ? item.ar : item.en}
                  </button>
                )
              })}
            </div>
            <label className="block text-sm font-medium text-gray-700">
              {t.note}
              <textarea rows={3} value={notes[optionsEntry.servantId] ?? ''} placeholder={t.notePlaceholder}
                onChange={e => onNote(optionsEntry.servantId, e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 p-2 text-base font-normal focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500" />
            </label>
            <button type="button" onClick={() => setOptionsOpen(false)}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-gray-100 px-3 text-sm font-medium text-gray-700 hover:bg-gray-200 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500">
              <Check className="h-4 w-4" aria-hidden="true" />{t.done}
            </button>
          </div>
        )}
      </Modal>
    </section>
  )
}
