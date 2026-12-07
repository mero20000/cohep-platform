'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Loader2 } from 'lucide-react'
import { useToast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { http } from '@/lib/http-client'
import { TableSkeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/empty-state'
import { DetailDrawer, DetailSection } from '@/components/ui/detail-drawer'

type Lang = 'en' | 'ar'
type ServantStatus = 'present' | 'late' | 'absent' | 'excused'

// Shapes of GET /attendance/servants/summary and /servants/:id/history. Dates arrive as ISO strings.
interface ServantStats {
  rate: number | null
  attended: number
  counted: number
  recordCount: number
  lastAttendedAt: string | null
  lastAbsentAt: string | null
  missedStreak: number
}
interface ServantRow {
  servantId: string
  name: string
  nameAr: string | null
  groupId: string | null
  groupName: string | null
  groupNameAr?: string | null
  levelId: string | null
  levelName: string | null
  levelNameAr?: string | null
  stats: ServantStats
  needsCheckIn: boolean
  lastFollowUpAt: string | null
}
/** GET /attendance/servants/summary. An older backend returned the bare array, which is still tolerated. */
interface ServantSummary { viewer?: { canFollowUp: boolean }; servants?: ServantRow[] }
function parseSummary(data: ServantSummary | ServantRow[] | null | undefined): { rows: ServantRow[]; canFollowUp: boolean } {
  if (Array.isArray(data)) return { rows: data, canFollowUp: true }
  // A missing viewer field means the viewer may log follow-ups (the server still enforces it).
  return { rows: data?.servants ?? [], canFollowUp: data?.viewer?.canFollowUp !== false }
}

const currentUserId = () => {
  try { return JSON.parse(localStorage.getItem('user') || '{}').id || '' } catch { return '' }
}

interface ServantHistory {
  servant: { id: string; name: string; nameAr: string | null }
  stats: ServantStats
  records: Array<{ sessionId: string; date: string; groupName: string | null; status: ServantStatus; autoMarked: boolean; note: string | null }>
  followUps: Array<{ id: string; contactedAt: string; contactedByName: string; note: string | null }>
}

const FOLLOW_UP_NOTE_MAX = 1000

const t = (lang: Lang, en: string, ar: string) => (lang === 'ar' ? ar : en)

/** "Missed last N classes", with Arabic singular / dual / 3-10 plural / 11+ singular agreement. */
export function missedLabel(n: number, lang: Lang): string {
  if (lang === 'ar') {
    if (n === 1) return 'غاب عن آخر حصة'
    if (n === 2) return 'غاب عن آخر حصتين'
    return n <= 10 ? `غاب عن آخر ${n} حصص` : `غاب عن آخر ${n} حصة`
  }
  return n === 1 ? 'Missed last class' : `Missed last ${n} classes`
}

const formatDate = (iso: string | null, lang: Lang) =>
  iso ? new Date(iso).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'

const servantName = (s: { name: string; nameAr: string | null }, lang: Lang) => (lang === 'ar' && s.nameAr ? s.nameAr : s.name)
/** Group and level names follow the UI language, falling back to the English name. */
const groupLabel = (r: ServantRow, lang: Lang) => (lang === 'ar' && r.groupNameAr ? r.groupNameAr : r.groupName)
const levelLabel = (r: ServantRow, lang: Lang) => (lang === 'ar' && r.levelNameAr ? r.levelNameAr : r.levelName)

const STATUS_LABEL: Record<ServantStatus, { en: string; ar: string; variant: 'success' | 'warning' | 'danger' | 'info' }> = {
  present: { en: 'Present', ar: 'حاضر', variant: 'success' },
  late: { en: 'Late', ar: 'متأخر', variant: 'warning' },
  absent: { en: 'Absent', ar: 'غائب', variant: 'danger' },
  excused: { en: 'Excused', ar: 'معتذر', variant: 'info' },
}

function Meta({ items }: { items: Array<string | null | undefined> }) {
  const shown = items.filter((i): i is string => !!i)
  return (
    <>
      {shown.map((item, i) => (
        <span key={i} className="inline-flex items-center gap-1.5">
          {i > 0 && <span aria-hidden className="text-gray-300">·</span>}
          <span>{item}</span>
        </span>
      ))}
    </>
  )
}

export function ServantsInsights({ lang }: { lang: Lang }) {
  const { toast } = useToast()
  const [rows, setRows] = useState<ServantRow[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [canFollowUp, setCanFollowUp] = useState(true)
  const historyRequest = useRef(0)
  const [groupFilter, setGroupFilter] = useState('')
  const [levelFilter, setLevelFilter] = useState('')

  const [followUpFor, setFollowUpFor] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  const [historyFor, setHistoryFor] = useState<string | null>(null)
  const [history, setHistory] = useState<ServantHistory | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const parsed = parseSummary(await http.get<ServantSummary>('/attendance/servants/summary'))
      setRows(parsed.rows)
      setCanFollowUp(parsed.canFollowUp)
    } catch (e: any) {
      const message = e?.message || t(lang, 'Failed to load servants', 'فشل تحميل الخدام')
      setLoadError(message)
      toast('error', t(lang, 'Failed to load servants', 'فشل تحميل الخدام'), message)
    }
  }, [lang, toast])

  useEffect(() => { load() }, [load])

  const openHistory = useCallback(async (servantId: string) => {
    // Only the newest request may touch the drawer: a slow response for a servant the
    // user has since moved on from (or closed) must not overwrite what is on screen.
    const requestId = ++historyRequest.current
    setHistoryFor(servantId)
    setHistory(null)
    setHistoryError('')
    setHistoryLoading(true)
    try {
      const data = await http.get<ServantHistory>(`/attendance/servants/${servantId}/history`)
      if (requestId !== historyRequest.current) return
      setHistory(data)
    } catch (e: any) {
      if (requestId !== historyRequest.current) return
      setHistoryError(e?.message || t(lang, 'Failed to load history', 'فشل تحميل السجل'))
    }
    setHistoryLoading(false)
  }, [lang])

  const closeHistory = useCallback(() => {
    historyRequest.current++
    setHistoryFor(null)
    setHistoryLoading(false)
  }, [])

  const submitFollowUp = async (servantId: string) => {
    setSaving(true)
    try {
      const trimmed = note.trim()
      await http.post(`/attendance/servants/${servantId}/follow-ups`, trimmed ? { note: trimmed } : {})
      toast('success', t(lang, 'Follow-up logged', 'تم تسجيل التواصل'))
      setFollowUpFor(null)
      setNote('')
      await load()
    } catch (e: any) {
      // The summary's viewer flag is the main gate; a 403 here is a per-attempt refusal for this card only.
      if (e?.status === 403) {
        setFollowUpFor(null)
        setNote('')
      }
      toast('error', t(lang, 'Could not log the follow-up', 'تعذر تسجيل التواصل'), e?.message || '')
    }
    setSaving(false)
  }

  const groups = useMemo(() => {
    const m = new Map<string, string>()
    for (const r of rows ?? []) { const name = groupLabel(r, lang); if (r.groupId && name) m.set(r.groupId, name) }
    return [...m.entries()]
  }, [rows, lang])
  const levels = useMemo(() => {
    const m = new Map<string, string>()
    for (const r of rows ?? []) { const name = levelLabel(r, lang); if (r.levelId && name) m.set(r.levelId, name) }
    return [...m.entries()]
  }, [rows, lang])

  if (!rows && !loadError) return <TableSkeleton rows={5} cols={3} />

  if (!rows) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white">
        <EmptyState
          title={t(lang, 'Failed to load servants', 'فشل تحميل الخدام')}
          description={loadError}
          action={<Button onClick={load} className="min-h-[44px]">{t(lang, 'Retry', 'إعادة المحاولة')}</Button>}
        />
      </div>
    )
  }

  const needsCheckIn = rows.filter(r => r.needsCheckIn)
  const visible = rows.filter(r => (!groupFilter || r.groupId === groupFilter) && (!levelFilter || r.levelId === levelFilter))
  const historyRow = rows.find(r => r.servantId === historyFor)
  const selectClass = 'min-h-[44px] w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 sm:w-auto'

  return (
    <div className="space-y-6">
      {needsCheckIn.length > 0 && (
        <section className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 sm:p-6">
          <h3 className="font-semibold text-gray-900">{t(lang, 'Needs a check-in', 'يحتاجون إلى افتقاد')}</h3>
          <p className="mb-4 mt-1 text-xs text-gray-600">
            {t(lang, 'Missed two or more classes in a row and nobody has reached out since.', 'غابوا عن حصتين متتاليتين أو أكثر ولم يتم التواصل معهم بعد.')}
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {needsCheckIn.map(r => {
              const open = followUpFor === r.servantId
              return (
                <div key={r.servantId} data-testid={`checkin-${r.servantId}`} className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-gray-900">{servantName(r, lang)}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-gray-500">
                      <Meta items={[groupLabel(r, lang), levelLabel(r, lang)]} />
                    </p>
                  </div>
                  <div className="space-y-1 text-sm">
                    <p data-testid="missed" className="font-medium text-red-700">{missedLabel(r.stats.missedStreak, lang)}</p>
                    <p className="text-xs text-gray-500">
                      {t(lang, 'Last attended', 'آخر حضور')}: {formatDate(r.stats.lastAttendedAt, lang)}
                    </p>
                  </div>
                  {canFollowUp && !open && (
                    <Button variant="outline" disabled={saving} onClick={() => { setFollowUpFor(r.servantId); setNote('') }} className="min-h-[44px] w-full">
                      {t(lang, 'Contacted', 'تم التواصل')}
                    </Button>
                  )}
                  {canFollowUp && open && (
                    <div className="space-y-2">
                      <label className="block text-xs font-medium text-gray-700" htmlFor={`note-${r.servantId}`}>
                        {t(lang, 'Note (optional)', 'ملاحظة (اختياري)')}
                      </label>
                      <textarea
                        id={`note-${r.servantId}`}
                        value={note}
                        onChange={e => setNote(e.target.value)}
                        maxLength={FOLLOW_UP_NOTE_MAX}
                        rows={3}
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900"
                      />
                      <div className="flex gap-2">
                        <Button onClick={() => submitFollowUp(r.servantId)} disabled={saving} className="min-h-[44px] flex-1">
                          {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                          {t(lang, 'Save', 'حفظ')}
                        </Button>
                        <Button variant="ghost" onClick={() => setFollowUpFor(null)} disabled={saving} className="min-h-[44px]">
                          {t(lang, 'Cancel', 'إلغاء')}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )}

      <section className="rounded-xl border border-gray-200 bg-white p-4 sm:p-6">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-semibold text-gray-900">{t(lang, 'All servants', 'كل الخدام')}</h3>
            <p className="mt-1 text-xs text-gray-500">
              {t(lang, 'Attendance rate covers the last 12 weeks. Tap a servant for their history.', 'نسبة الحضور عن آخر 12 أسبوعًا. اضغط على الخادم لعرض سجله.')}
            </p>
          </div>
          {(groups.length > 1 || levels.length > 1) && (
            <div className="flex flex-col gap-2 sm:flex-row">
              {groups.length > 1 && (
                <select aria-label={t(lang, 'Group', 'المجموعة')} value={groupFilter} onChange={e => setGroupFilter(e.target.value)} className={selectClass}>
                  <option value="">{t(lang, 'All groups', 'كل المجموعات')}</option>
                  {groups.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              )}
              {levels.length > 1 && (
                <select aria-label={t(lang, 'Level', 'المستوى')} value={levelFilter} onChange={e => setLevelFilter(e.target.value)} className={selectClass}>
                  <option value="">{t(lang, 'All levels', 'كل المستويات')}</option>
                  {levels.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              )}
            </div>
          )}
        </div>

        {visible.length === 0 ? (
          <EmptyState
            size="sm"
            title={t(lang, 'No servants to show', 'لا يوجد خدام للعرض')}
            description={rows.length === 0 ? t(lang, 'No servants are in your scope yet.', 'لا يوجد خدام ضمن نطاقك بعد.') : t(lang, 'No servants match these filters.', 'لا يوجد خدام مطابقون لهذه التصفية.')}
          />
        ) : (
          <ul className="divide-y divide-gray-100">
            {visible.map(r => {
              const s = r.stats
              return (
                <li key={r.servantId}>
                  <button
                    type="button"
                    data-testid={`servant-row-${r.servantId}`}
                    onClick={() => openHistory(r.servantId)}
                    className="flex min-h-[56px] w-full flex-col gap-2 py-3 text-start hover:bg-gray-50 sm:flex-row sm:items-center sm:gap-4"
                  >
                    <div className="min-w-0 sm:flex-1">
                      <p className="truncate font-medium text-gray-900">{servantName(r, lang)}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-gray-500">
                        <Meta items={[groupLabel(r, lang), levelLabel(r, lang)]} />
                      </p>
                    </div>
                    {s.recordCount === 0 ? (
                      <div className="flex items-center gap-3 text-sm sm:justify-end">
                        <span data-testid="rate" className="font-semibold text-gray-900">—</span>
                        <span className="text-gray-500">{t(lang, 'No records yet', 'لا توجد سجلات بعد')}</span>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm sm:justify-end">
                        <span>
                          <span data-testid="rate" className="font-semibold text-gray-900">{s.rate === null ? '—' : `${s.rate}%`}</span>
                          <span className="ms-1.5 text-xs text-gray-500">
                            {s.counted > 0 ? `${s.attended} ${t(lang, 'of', 'من')} ${s.counted}` : t(lang, 'No counted classes', 'لا حصص محسوبة')}
                          </span>
                        </span>
                        {s.missedStreak > 0 && <span className="text-xs font-medium text-red-700">{missedLabel(s.missedStreak, lang)}</span>}
                        <span className="text-xs text-gray-500">{t(lang, 'Last attended', 'آخر حضور')}: {formatDate(s.lastAttendedAt, lang)}</span>
                      </div>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <DetailDrawer
        open={historyFor !== null}
        onClose={closeHistory}
        title={historyRow ? servantName(historyRow, lang) : history ? servantName(history.servant, lang) : t(lang, 'Servant history', 'سجل الخادم')}
        subtitle={historyRow ? [groupLabel(historyRow, lang), levelLabel(historyRow, lang)].filter(Boolean).join(' · ') : undefined}
      >
        {historyLoading && <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-gray-400" /></div>}
        {historyError && (
          <div className="space-y-3 text-center">
            <p className="text-sm text-red-700">{historyError}</p>
            {historyFor && <Button variant="outline" onClick={() => openHistory(historyFor)} className="min-h-[44px]">{t(lang, 'Retry', 'إعادة المحاولة')}</Button>}
          </div>
        )}
        {history && (
          <>
            <DetailSection label={t(lang, 'Recent classes', 'آخر الحصص')}>
              {history.records.length === 0 ? (
                <p className="text-sm text-gray-500">{t(lang, 'No records yet', 'لا توجد سجلات بعد')}</p>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {history.records.map(rec => {
                    const status = STATUS_LABEL[rec.status]
                    return (
                      <li key={rec.sessionId} data-testid="history-record" className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                        <div className="min-w-0">
                          <p className="font-medium text-gray-900">{formatDate(rec.date, lang)}</p>
                          {rec.groupName && <p className="text-xs text-gray-500">{rec.groupName}</p>}
                          {rec.note && <p className="mt-0.5 text-xs text-gray-600">{rec.note}</p>}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {rec.autoMarked && <Badge variant="outline">{t(lang, 'Auto', 'تلقائي')}</Badge>}
                          <Badge variant={status.variant}>{t(lang, status.en, status.ar)}</Badge>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </DetailSection>
            {/* The backend withholds the contact log from the servant it is about, so empty means "hidden" there. */}
            {history.servant.id !== currentUserId() && <DetailSection label={t(lang, 'Contact log', 'سجل التواصل')}>
              {history.followUps.length === 0 ? (
                <p className="text-sm text-gray-500">{t(lang, 'Nobody has reached out yet', 'لم يتم التواصل بعد')}</p>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {history.followUps.map(f => (
                    <li key={f.id} className="py-2.5 text-sm">
                      <p className="text-gray-900">
                        <span className="font-medium">{formatDate(f.contactedAt, lang)}</span>
                        {f.contactedByName && <span className="text-gray-500"> · {f.contactedByName}</span>}
                      </p>
                      {f.note && <p className="mt-0.5 text-gray-700">{f.note}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </DetailSection>}
          </>
        )}
      </DetailDrawer>
    </div>
  )
}
