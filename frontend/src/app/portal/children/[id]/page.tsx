'use client'

import { useState, useEffect, useCallback } from 'react'
import { useParams } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import Image from 'next/image'
import { http } from '@/lib/http-client'
import { useLanguage } from '@/lib/use-language'
import { assetUrl } from '@/lib/asset-url'
import { AudioPlayer } from '@/components/audio-player'
import DashboardHero from '../../../dashboard/hero'
import {
  Calendar, ClipboardCheck, TrendingUp, Loader2, ArrowLeft, User,
  CheckCircle2, Clock, XCircle, AlertCircle, Award, FileText,
  Star, Crown, Cross, Music, CheckCircle, Church, Plus, Sprout, X,
  Play, Headphones, BookOpen, Home, ChevronRight
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DatePicker } from '@/components/ui/date-picker'
import { TermReportModal } from '@/components/term-report-modal'
import { FormationArchiveModal } from '@/components/formation-archive-modal'
import { PhotoLightbox } from '@/components/photo-lightbox'

const API_ORIGIN = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api').replace(/\/api\/?$/, '').replace(/\/$/, '') || 'http://localhost:3001'

interface AttendanceRecord {
  id: string; date: string; status: string; homeworkStatus: string; note?: string;
  levelNumber?: number; levelName?: string;
}

interface AssessmentResult {
  id: string; assessmentId: string; title: string; titleAr?: string;
  subject?: string; subjectAr?: string; status: string;
  score: number; maxScore: number; percentage: number; passed: boolean; gradedAt?: string;
  referenceRecordingUrl?: string | null; referenceRecordingName?: string | null;
}

interface ProgressData {
  sessions: { id: string; scheduledDate: string; levelId: string }[];
  assessments: { id: string; createdAt: string; grades: { score: number; maxScore: number }[] }[];
}

interface GamificationData {
  rank?: number; totalStudents?: number; totalPoints?: number; badges?: number; xpToNextLevel?: number;
}

type TabType = 'attendance' | 'assessments' | 'progress' | 'practice'

const STATUS_COLORS: Record<string, string> = {
  present: 'bg-green-100 text-green-700', late: 'bg-amber-100 text-amber-700',
  absent: 'bg-red-100 text-red-700', excused: 'bg-gray-100 text-gray-600',
}

// Shared react-query cache for per-child data read by more than one component on this page.
// PracticeTogetherCard and PracticePanel both need current-lesson, and the page's fetchAll and
// PracticePanel both need assessments; sharing the cache means switching back to the Practice tab
// does not refetch them or flash a spinner. retry: false keeps the single-attempt behaviour these
// calls had before (the app-wide default is retry: 1, which would delay the "no lesson" case).
const CHILD_QUERY_STALE_MS = 60 * 1000
const childQueryKeys = {
  currentLesson: (childId: string) => ['parent-child', childId, 'current-lesson'] as const,
  practiceSummary: (childId: string) => ['parent-child', childId, 'practice-summary'] as const,
  assessments: (childId: string) => ['parent-child', childId, 'assessments'] as const,
}

function useChildQuery<T>(key: readonly unknown[], url: string) {
  return useQuery<T | null>({
    queryKey: key,
    // http.get resolves undefined on 204; react-query rejects undefined data, so store null.
    queryFn: async () => (await http.get<T>(url)) ?? null,
    staleTime: CHILD_QUERY_STALE_MS,
    retry: false,
  })
}

function LiturgySection({ childId, language }: { childId: string; language: string }) {
  const t = (en: string, ar: string) => language === 'ar' ? ar : en
  const [records, setRecords] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [logging, setLogging] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0])

  const fetchRecords = useCallback(async () => {
    try {
      const res = await http.get(`/parents/me/children/${childId}/liturgy`) as any[]
      setRecords(res || [])
    } catch { /* ignore */ }
    setLoading(false)
  }, [childId])

  useEffect(() => { fetchRecords() }, [fetchRecords])

  const handleLogLiturgy = async () => {
    setLogging(true)
    try {
      const res = await http.post(`/parents/me/children/${childId}/liturgy`, { date: selectedDate }) as { reopened?: boolean }
      setFeedback(res?.reopened
        // A previously rejected date can be claimed again; say so, rather than letting it
        // look like a fresh log that mysteriously kept its old rejection.
        ? t('Re-submitted for verification.', 'تم إعادة الإرسال للتحقق.')
        : t('Logged! Awaiting verification.', 'تم التسجيل! في انتظار التحقق.'))
      fetchRecords()
      setTimeout(() => setFeedback(null), 3000)
    } catch (err: any) {
      if (err.status === 409) {
        setFeedback(t('Already logged for this date', 'تم التسجيل مسبقًا لهذا التاريخ'))
      } else {
        setFeedback(t('Error logging liturgy', 'حدث خطأ في التسجيل'))
      }
      setTimeout(() => setFeedback(null), 3000)
    }
    setLogging(false)
  }

  const verifiedCount = records.filter(r => r.status === 'verified').length
  const threshold = 10

  return (
    <div className="rounded-xl border border-amber-100 bg-linear-to-br from-amber-50 to-white p-5 mb-6">
      <div className="flex items-center gap-2 mb-4">
        <Church className="w-5 h-5 text-amber-700" />
        <h3 className="font-semibold text-lg text-gray-900">{t('Liturgy Attendance', 'حضور القداسات')}</h3>
      </div>

      <div className="flex items-center gap-3 mb-4">
        <label htmlFor="liturgy-date" className="sr-only">{t('Liturgy date', 'تاريخ القداس')}</label>
        <div className="w-44">
          <DatePicker
            id="liturgy-date"
            value={selectedDate}
            onChange={setSelectedDate}
            max={new Date().toISOString().split('T')[0]}
          />
        </div>
        <button
          onClick={handleLogLiturgy}
          disabled={logging}
          className="flex items-center gap-2 px-5 py-2 rounded-lg font-medium text-sm bg-amber-600 text-white hover:bg-amber-700 active:scale-95 transition-all disabled:opacity-50"
        >
          {logging ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
          {t('Log Liturgy', 'تسجيل القداس')}
        </button>
      </div>

      {feedback && (
        <p className="text-sm font-medium text-amber-700 mb-3 animate-pulse">{feedback}</p>
      )}

      <p className="text-sm text-gray-500 mb-3">
        {verifiedCount} {t('verified liturgies', 'قداس معتمد')}
        {verifiedCount < threshold && ` — ${threshold - verifiedCount} ${t('more for Faithful Worshipper badge', 'متبقي لشارة المُصلّي الأمين')}`}
      </p>

      {!loading && records.length > 0 && (
        <div className="space-y-2 max-h-48 overflow-y-auto">
          {records.map(r => (
            <div key={r.id} className="p-2 bg-white rounded-lg border border-gray-100">
              <div className="flex items-center justify-between">
                <span className="text-sm text-gray-700">{new Date(r.date).toLocaleDateString('en-GB')}</span>
                <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                  r.status === 'verified' ? 'bg-green-100 text-green-700' :
                  r.status === 'rejected' ? 'bg-red-100 text-red-700' :
                  'bg-yellow-100 text-yellow-700'
                }`}>
                  {r.status === 'verified' ? t('Verified', 'معتمد') :
                   r.status === 'rejected' ? t('Rejected', 'مرفوض') :
                   t('Pending', 'قيد الانتظار')}
                </span>
              </div>
              {/* This branch existed already but was unreachable: rejection deleted the
                  row, so a refused claim simply vanished instead of explaining itself. */}
              {r.status === 'rejected' && (
                <p className="mt-1 text-xs text-red-700">
                  {r.rejectionReason
                    ? `“${r.rejectionReason}”`
                    : t('No reason was given. You can log this date again.', 'لم يُذكر سبب. يمكنك تسجيل هذا التاريخ مرة أخرى.')}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function MilestonesSection({ childId, language }: { childId: string; language: string }) {
  const t = (en: string, ar: string) => language === 'ar' ? ar : en
  const [milestones, setMilestones] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null)
  const [lightboxCaption, setLightboxCaption] = useState('')

  useEffect(() => {
    (async () => {
      try {
        const res = await http.get(`/parents/me/children/${childId}/milestones`) as { milestones: any[] }
        setMilestones(res?.milestones || [])
      } catch { /* ignore */ }
      setLoading(false)
    })()
  }, [childId])

  const iconMap: Record<string, string> = { book: '📖', church: '⛪', award: '🏅' }

  const photoUrl = (m: any) => {
    if (m.milestonePhotoUrl) return m.milestonePhotoUrl
    if (m.photoUrl) return m.photoUrl
    return null
  }

  const photoCaption = (m: any) => {
    if (m.milestoneCaption) return m.milestoneCaption
    if (m.servantNote) return m.servantNote
    return ''
  }

  return (
    <div className="rounded-xl border border-purple-100 bg-linear-to-br from-purple-50 to-white p-5 mb-6">
      <div className="flex items-center gap-2 mb-4">
        <Sprout className="w-5 h-5 text-purple-700" />
        <h3 className="font-semibold text-lg text-gray-900">{t('Spiritual Milestones', 'محطات النمو الروحي')}</h3>
      </div>
      {loading ? (
        <div className="flex justify-center py-4"><Loader2 className="w-5 h-5 animate-spin text-gray-500" /></div>
      ) : milestones.length === 0 ? (
        <p className="text-sm text-gray-500">{t('No milestones yet. Keep learning!', 'لا توجد محطات بعد. استمر في التعلم!')}</p>
      ) : (
        <div className="space-y-3 max-h-80 overflow-y-auto pe-1">
          {milestones.map((m: any, i: number) => {
            const img = photoUrl(m)
            const cap = photoCaption(m)
            return (
              <div key={i} className="flex items-start gap-3 p-2 rounded-lg hover:bg-white/60 transition-colors">
                <span className="text-lg mt-0.5 shrink-0">{iconMap[m.icon] || '⭐'}</span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-gray-800">{language === 'ar' ? m.label.ar : m.label.en}</p>
                  <p className="text-xs text-gray-500 mt-0.5">{new Date(m.date).toLocaleDateString('en-GB')}</p>
                  {img && (
                    <Image
                      src={img}
                      alt={cap}
                      width={128}
                      height={96}
                      className="mt-2 w-32 h-24 object-cover rounded-lg cursor-pointer hover:opacity-80 border border-gray-200"
                      onClick={() => { setLightboxSrc(img); setLightboxCaption(cap) }}
                    />
                  )}
                  {cap && <p className="text-sm text-gray-600 mt-1 italic">&ldquo;{cap}&rdquo;</p>}
                </div>
              </div>
            )
          })}
        </div>
      )}
      {lightboxSrc && (
        <PhotoLightbox src={lightboxSrc} caption={lightboxCaption} onClose={() => setLightboxSrc(null)} />
      )}
    </div>
  )
}

function PracticeTogetherCard({ childId, language }: { childId: string; language: string }) {
  const t = (en: string, ar: string) => language === 'ar' ? ar : en
  const queryClient = useQueryClient()
  const lessonQuery = useChildQuery<any>(childQueryKeys.currentLesson(childId), `/parents/me/children/${childId}/current-lesson`)
  const summaryQuery = useChildQuery<any>(childQueryKeys.practiceSummary(childId), `/parents/me/children/${childId}/practice-summary`)
  const lesson = lessonQuery.data
  const summary = summaryQuery.data
  const [practicing, setPracticing] = useState(false)
  const [xpFeedback, setXpFeedback] = useState<string | null>(null)

  const handlePractice = async () => {
    if (!lesson?.lesson || practicing) return
    setPracticing(true)
    try {
      const res = await http.post(`/parents/me/children/${childId}/practice`, { lessonId: lesson.lesson.id }) as any
      setXpFeedback(`+${res.xpAwarded} XP`)
      queryClient.setQueryData(childQueryKeys.practiceSummary(childId), { weeklyCount: res.weeklyCount, weeklyLimit: res.weeklyLimit, lastPracticedAt: new Date().toISOString(), totalPractices: (summary?.totalPractices || 0) + 1 })
      setTimeout(() => setXpFeedback(null), 3000)
    } catch (err: any) {
      if (err.status === 429) {
        setXpFeedback(t('Weekly limit reached!', 'تم الوصول للحد الأسبوعي!'))
        setTimeout(() => setXpFeedback(null), 3000)
      }
    }
    setPracticing(false)
  }

  // Stay hidden until both requests settle (as before), but only the lesson is required:
  // a failed practice-summary no longer hides the card, it just omits the weekly count.
  if (lessonQuery.isPending || summaryQuery.isPending) return null
  if (!lesson?.lesson) return null

  const limitReached = summary && summary.weeklyCount >= summary.weeklyLimit

  return (
    <div className="rounded-xl border border-indigo-100 bg-linear-to-br from-indigo-50 to-white p-5 mb-6">
      <div className="flex items-center gap-2 mb-4">
        <Music className="w-5 h-5 text-indigo-600" />
        <h3 className="font-semibold text-lg text-gray-900">{t('Practice Together', 'تدرب معًا')}</h3>
      </div>

      <p className="text-sm text-gray-600 mb-3">
        {t('Current Lesson:', 'الدرس الحالي:')} <span className="font-medium text-gray-900">{language === 'ar' ? (lesson.lesson.titleAr || lesson.lesson.title) : lesson.lesson.title}</span>
      </p>

      {lesson.lesson.sessions?.map((s: any) => (
        <details key={s.id} className="mb-2 group">
          <summary className="flex items-center gap-2 cursor-pointer text-sm font-medium text-gray-700 hover:text-indigo-600">
            <Music className="w-4 h-4 text-indigo-400" />
            {language === 'ar' ? (s.titleAr || s.title) : s.title}
          </summary>
          <div className="mt-2 ms-6 p-3 bg-white rounded-lg border border-gray-100 text-sm space-y-2">
            {s.contentCoptic && <p className="font-coptic text-lg text-gray-800" dir="ltr">{s.contentCoptic}</p>}
            {s.contentEn && <p className="text-gray-600">{s.contentEn}</p>}
            {s.contentAr && <p className="text-gray-600 text-end" dir="rtl">{s.contentAr}</p>}
            <div className="mt-2 h-12 bg-gray-50 rounded flex items-center justify-center text-xs text-gray-500">
              {t('Audio coming soon', 'التسجيل الصوتي قريبًا')} 🎧
            </div>
          </div>
        </details>
      ))}

      <div className="mt-4 flex items-center gap-3">
        <button
          onClick={handlePractice}
          disabled={limitReached || practicing}
          className={`flex items-center gap-2 px-5 py-2 rounded-lg font-medium text-sm transition-all ${
            limitReached
              ? 'bg-gray-200 text-gray-500 cursor-not-allowed'
              : 'bg-indigo-600 text-white hover:bg-indigo-700 active:scale-95'
          }`}
        >
          {practicing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
          {limitReached ? t('Weekly limit reached', 'تم الوصول للحد الأسبوعي') : t("We practiced together!", 'تدربنا معًا!')}
        </button>
        {xpFeedback && (
          <span className={`text-sm font-bold animate-pulse ${xpFeedback.includes('+') ? 'text-green-600' : 'text-amber-600'}`}>
            {xpFeedback}
          </span>
        )}
      </div>

      {summary && (
        <p className="mt-2 text-sm text-gray-500">
          {t('Practiced', 'تم التدرب')} {summary.weeklyCount}x {t('this week', 'هذا الأسبوع')}
          {summary.weeklyLimit > 0 && ` · ${t('Limit', 'الحد الأقصى')}: ${summary.weeklyLimit}`}
        </p>
      )}
    </div>
  )
}

function PracticePanel({ childId, lang }: { childId: string; lang: string }) {
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en)
  const lessonQuery = useChildQuery<any>(childQueryKeys.currentLesson(childId), `/parents/me/children/${childId}/current-lesson`)
  const assessmentsQuery = useChildQuery<any[]>(childQueryKeys.assessments(childId), `/parents/me/children/${childId}/assessments`)
  const lesson = lessonQuery.data
  const assessments: any[] = assessmentsQuery.data ?? []
  // Spinner only for the first load; cached (even stale) data renders immediately.
  const loading = lessonQuery.isPending || assessmentsQuery.isPending
  const [practicing, setPracticing] = useState(false)
  const [practiceResult, setPracticeResult] = useState<any>(null)
  const [reportOpen, setReportOpen] = useState(false)
  const [reportAssessmentId, setReportAssessmentId] = useState('')
  const [reportScore, setReportScore] = useState('')
  const [reportNotes, setReportNotes] = useState('')
  const [reporting, setReporting] = useState(false)
  const [reportResult, setReportResult] = useState<any>(null)

  const handlePractice = async () => {
    if (!lesson?.lesson?.id) return
    setPracticing(true)
    try {
      const res = await http.post<any>(`/parents/me/children/${childId}/practice`, { lessonId: lesson.lesson.id })
      setPracticeResult(res)
    } catch {}
    setPracticing(false)
  }

  const handleReport = async () => {
    if (!reportAssessmentId || !reportScore) return
    setReporting(true)
    try {
      const res = await http.post<any>(`/parents/me/children/${childId}/report-assessment`, {
        assessmentId: reportAssessmentId,
        score: Number(reportScore),
        notes: reportNotes || undefined,
      })
      setReportResult(res)
      setReportOpen(false)
      setReportScore('')
      setReportNotes('')
    } catch {}
    setReporting(false)
  }

  if (loading) return (
    <div className="flex items-center justify-center py-12">
      <Loader2 className="h-6 w-6 animate-spin text-gold-600" />
    </div>
  )

  if (!lesson?.lesson) return (
    <div className="rounded-xl border border-gray-200 bg-white p-12 text-center">
      <BookOpen className="mx-auto h-10 w-10 text-gray-300 mb-3" />
      <p className="text-gray-500 text-sm">{t('No current lesson available', 'لا يوجد درس حالي')}</p>
    </div>
  )

  const isFallback = lesson.source === 'subject_item_level'
  const subjectItems: any[] = isFallback ? (lesson.subjectItems || []) : (lesson.subjectItem ? [lesson.subjectItem] : [])

  const renderItemCard = (item: any) => {
    const hasRecording = !!item.recordingUrl
    const hasHazzat = !!item.hazzat
    const hasPresentation = !!item.presentationUrl
    return (
      <div key={item.id} className="rounded-lg bg-white/70 border border-blue-100 p-4 space-y-2">
        <div>
          <h4 className="font-bold text-gray-900">
            {lang === 'ar' && item.nameAr ? item.nameAr : item.name}
          </h4>
          {item.nameCoptic && <p className="text-xs text-gray-500">{item.nameCoptic}</p>}
        </div>
        {hasRecording && (
          <div>
            <div className="flex items-center gap-2 text-sm text-gray-700 mb-1">
              <Play className="h-4 w-4 text-blue-600" />
              {t('Listening Recording', 'تسجيل الاستماع')}
            </div>
            <AudioPlayer src={assetUrl(item.recordingUrl)} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {hasHazzat && (
            <a href={assetUrl(item.hazzat)} target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-1.5 rounded-lg bg-blue-50 border border-blue-100 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 transition-colors">
              <FileText className="h-3.5 w-3.5" />
              {t('Hazzat', 'الحزّات')}
            </a>
          )}
          {hasPresentation && (
            <a href={assetUrl(item.presentationUrl)} target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-1.5 rounded-lg bg-blue-50 border border-blue-100 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 transition-colors">
              <BookOpen className="h-3.5 w-3.5" />
              {t('Presentation', 'العرض')}
            </a>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Header card */}
      <div className="rounded-xl border border-blue-200 bg-linear-to-r from-blue-50 to-amber-50 p-5">
        <div className="flex items-center gap-2 mb-3">
          <Headphones className="h-5 w-5 text-blue-600" />
          <h3 className="font-semibold text-blue-800">
            {t('Practice Together', 'تمرن مع بعض')}
          </h3>
        </div>

        {isFallback ? (
          <>
            <div className="rounded-lg bg-white/70 border border-blue-100 p-4 mb-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-1">
                {t('Subject Items for Your Level', 'عناصر المنهج لمستوى طفلك')}
                {lesson.level && <span className="ms-2">· {t('Level', 'المستوى')} {lesson.level.number}</span>}
              </p>
              <p className="text-sm text-gray-600">
                {t(
                  'These are the hymns and liturgical items allocated for your child\'s level. Practice them together at home!',
                  'هذه التراتيل والعناصر الكنسية المخصصة لمستوى طفلك. تمرنوا معاً في المنزل!'
                )}
              </p>
            </div>
            <div className="space-y-3">
              {subjectItems.map(renderItemCard)}
            </div>
          </>
        ) : (
          <>
            <div className="rounded-lg bg-white/70 border border-blue-100 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-1">
                {lesson.subject?.nameAr && lang === 'ar' ? lesson.subject.nameAr : lesson.subject?.name}
                {lesson.level && <span className="ms-2">· {t('Level', 'المستوى')} {lesson.level.number}</span>}
              </p>
              <h4 className="font-bold text-gray-900 text-lg">
                {lang === 'ar' && lesson.lesson.titleAr ? lesson.lesson.titleAr : lesson.lesson.title}
              </h4>
              {lesson.lesson.titleCoptic && (
                <p className="text-sm text-gray-500 mt-0.5">{lesson.lesson.titleCoptic}</p>
              )}
              {lesson.lesson.description && (
                <p className="text-sm text-gray-600 mt-2 line-clamp-2">
                  {lang === 'ar' && lesson.lesson.descriptionAr ? lesson.lesson.descriptionAr : lesson.lesson.description}
                </p>
              )}
            </div>
            {subjectItems.length > 0 && (
              <div className="mt-3 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                  {t('Reference Materials', 'المراجع')}
                </p>
                {subjectItems.map(renderItemCard)}
              </div>
            )}
            {lesson.lesson.sessions?.length > 0 && (
              <div className="mt-3 space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                  {t('Sessions', 'الحصص')}
                </p>
                {lesson.lesson.sessions.map((s: any) => (
                  <div key={s.id} className="rounded-lg bg-white/50 border border-blue-50 p-2 text-sm">
                    <span className="font-medium text-gray-700">{lang === 'ar' && s.titleAr ? s.titleAr : s.title}</span>
                    {s.contentCoptic && <span className="ms-2 text-gray-500 text-xs">({s.contentCoptic})</span>}
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {/* Practice button (only when a lesson exists for logging) */}
        {lesson.lesson?.id && (
          <div className="mt-4 flex items-center gap-3">
            <button onClick={handlePractice} disabled={practicing || !!practiceResult}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                practiceResult
                  ? 'bg-green-100 text-green-700 border border-green-200'
                  : 'bg-blue-600 text-white hover:bg-blue-700'
              } disabled:opacity-50`}>
              {practiceResult ? <CheckCircle className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              {practiceResult
                ? t(`Practiced! +${practiceResult.xpAwarded} XP`, `تم التمرين! +${practiceResult.xpAwarded} نقطة`)
                : practicing ? t('Logging...', 'جاري التسجيل...') : t('Log Practice Session', 'تسجيل جلسة تمرين')
              }
            </button>
          </div>
        )}
      </div>

      {/* Assessment reporting */}
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5 text-amber-600" />
            <h3 className="font-semibold text-gray-800">
              {t('Report Assessment', 'تقييم الواجب المنزلي')}
            </h3>
          </div>
          <button onClick={() => setReportOpen(!reportOpen)}
            className="text-sm text-blue-600 hover:text-blue-800">
            {reportOpen ? t('Cancel', 'إلغاء') : t('Report Result', 'إبلاغ النتيجة')}
          </button>
        </div>

        {reportOpen && (
          <div className="space-y-3 mt-3">
            <select value={reportAssessmentId} onChange={e => setReportAssessmentId(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
              <option value="">{t('Select assessment...', 'اختر التقييم...')}</option>
              {assessments.map(a => (
                <option key={a.assessmentId} value={a.assessmentId}>
                  {lang === 'ar' && a.titleAr ? a.titleAr : a.title} ({a.subject})
                </option>
              ))}
            </select>
            <input type="number" min="0" placeholder={t('Score', 'الدرجة')}
              value={reportScore} onChange={e => setReportScore(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            <textarea placeholder={t('Notes (optional)', 'ملاحظات (اختياري)')}
              value={reportNotes} onChange={e => setReportNotes(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" rows={2} />
            <button onClick={handleReport} disabled={reporting || !reportAssessmentId || !reportScore}
              className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 transition-colors">
              {reporting ? t('Submitting...', 'جاري الإرسال...') : t('Submit Report', 'إرسال التقرير')}
            </button>
          </div>
        )}

        {reportResult && (
          <div className="mt-3 rounded-lg bg-green-50 border border-green-200 p-3 text-sm text-green-700">
            {t('Reported', 'تم الإبلاغ')}: {reportResult.title} — {reportResult.score}/{reportResult.maxScore} ({reportResult.percentage}%)
            {reportResult.passed ? ' ✅' : ''}
          </div>
        )}
      </div>
    </div>
  )
}

export default function ChildDetailPage() {
  const { id } = useParams()
  const lang = useLanguage()
  const queryClient = useQueryClient()
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en)

  useEffect(() => {
    document.documentElement.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr')
    document.documentElement.setAttribute('lang', lang)
  }, [lang])

  const [tab, setTab] = useState<TabType>('attendance')
  const [drill, setDrill] = useState<null | 'xp' | 'badges'>(null)
  const [drillLoading, setDrillLoading] = useState(false)
  const [xpItems, setXpItems] = useState<Array<{ id: string; amount: number; type: string; description?: string; createdAt: string }>>([])
  const [badgeItems, setBadgeItems] = useState<Array<{ id: string; awardedAt: string; badge: { id: string; name: string; nameAr?: string; description?: string; iconUrl?: string } }>>([])

  const openDrill = async (kind: 'xp' | 'badges') => {
    setDrill(kind)
    setDrillLoading(true)
    try {
      if (kind === 'xp') {
        const res = await http.get<{ items: typeof xpItems }>(`/gamification/students/${id}/transactions`)
        setXpItems(res.items || [])
      } else {
        const res = await http.get<typeof badgeItems>(`/gamification/students/${id}/badges`)
        setBadgeItems(res || [])
      }
    } catch { /* keep panel empty on failure */ }
    setDrillLoading(false)
  }
  const [student, setStudent] = useState<{ firstName: string; lastName: string; firstNameAr?: string; lastNameAr?: string; photoUrl?: string; studentCode: string; levelNumber: number; levelName: string; groupName: string } | null>(null)
  const [gamification, setGamification] = useState<GamificationData | null>(null)
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([])
  const [assessments, setAssessments] = useState<AssessmentResult[]>([])
  const [progress, setProgress] = useState<ProgressData | null>(null)
  const [loading, setLoading] = useState(true)
  const [showReportModal, setShowReportModal] = useState(false)
  const [showArchive, setShowArchive] = useState(false)

  useEffect(() => {
    if (!id) return
    const fetchAll = async () => {
      setLoading(true)
      try {
        const [stuRes, attRes, asmRes, proRes] = await Promise.all([
          http.get<any>(`/parents/me/children/${id}`),
          http.get<any[]>(`/parents/me/children/${id}/attendance`),
          http.get<any[]>(`/parents/me/children/${id}/assessments`),
          http.get<any>(`/parents/me/children/${id}/progress`),
        ])
        if (stuRes) {
          const s = stuRes
          setStudent({ firstName: s.firstName, lastName: s.lastName, firstNameAr: s.firstNameAr, lastNameAr: s.lastNameAr, photoUrl: s.photoUrl, studentCode: s.studentCode, levelNumber: s.levelNumber ?? s.level?.number, levelName: s.levelName ?? s.level?.name, groupName: s.groupName ?? s.group?.name })
          if (s.rank || s.totalPoints || s.badges) {
            setGamification({ rank: s.rank, totalStudents: s.totalStudents, totalPoints: s.totalPoints, badges: s.badges, xpToNextLevel: s.xpToNextLevel })
          }
        }
        if (attRes) setAttendance(attRes)
        if (asmRes) {
          setAssessments(asmRes)
          // Seed the shared cache so PracticePanel reads these without another request.
          queryClient.setQueryData(childQueryKeys.assessments(id as string), asmRes)
        }
        if (proRes) setProgress(proRes)
      } catch { /* ignore */ }
      setLoading(false)
    }
    fetchAll()
  }, [id, queryClient])

  if (loading) return (
    <div className="flex items-center justify-center py-20">
      <Loader2 className="h-8 w-8 animate-spin text-gold-700" />
    </div>
  )

  const tabs: { id: TabType; label: string; icon: any }[] = [
    { id: 'attendance', label: t('Attendance', 'الحضور'), icon: Calendar },
    { id: 'assessments', label: t('Assessments', 'التقييمات'), icon: ClipboardCheck },
    { id: 'practice', label: t('Practice', 'التمرين'), icon: Headphones },
    { id: 'progress', label: t('Progress', 'التقدم'), icon: TrendingUp },
  ]

  return (
    <div className={`space-y-6 ${lang === 'ar' ? 'rtl' : 'ltr'}`} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <Link href="/portal" className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {t('Back to Children', 'العودة للأبناء')}
      </Link>

      {student && (
        <DashboardHero
          bg="var(--hymn-navy)"
          orbTint="bg-blue-500/10"
          avatar={
            student.photoUrl ? (
              <Image src={student.photoUrl.startsWith('http') ? student.photoUrl : API_ORIGIN + student.photoUrl} alt="" width={64} height={64} className="h-16 w-16 object-cover" />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center bg-white/10 text-xl font-bold text-white">
                {student.firstName[0]}{student.lastName[0]}
              </div>
            )
          }
          title={
            <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span lang={lang === 'ar' ? 'ar' : 'en'} className="line-clamp-1">{(lang === 'ar' && student.firstNameAr) ? `${student.firstNameAr} ${student.lastNameAr}` : `${student.firstName} ${student.lastName}`}</span>
              {student.firstNameAr && <span lang={lang === 'ar' ? 'en' : 'ar'} className="text-white/60 text-sm font-normal">{lang === 'ar' ? `${student.firstName} ${student.lastName}` : `${student.firstNameAr} ${student.lastNameAr}`}</span>}
            </span>
          }
          badges={
            <span className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-2.5 py-1 text-xs font-semibold text-white">
                {t('Level', 'المستوى')} {student.levelNumber} · {student.groupName}
              </span>
              <span className="text-white/60 text-xs">{t('Code', 'الكود')}: {student.studentCode}</span>
            </span>
          }
        >
          {(() => {
            const recent = attendance.slice(0, 8)
            const absentCount = recent.filter(r => r.status === 'absent').length
            const rate = attendance.length ? (attendance.filter(r => r.status === 'present' || r.status === 'late').length / attendance.length) * 100 : 100
            const needsAttention = attendance.length >= 3 && (absentCount >= 2 || rate < 70)
            if (!needsAttention) return null
            const msg = rate < 70 ? t(`Needs attention — ${Math.round(rate)}% attendance`, `يحتاج متابعة — الحضور ${Math.round(rate)}%`) : t('Needs attention — recent absences', 'يحتاج متابعة — غيابات حديثة')
            return (
              <div className="mb-3 flex items-center gap-2 rounded-xl bg-amber-500/15 border border-amber-400/25 px-3.5 py-2.5 text-sm text-amber-200">
                <AlertCircle className="h-4 w-4 text-amber-300 shrink-0" />
                {msg}
              </div>
            )
          })()}
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setShowReportModal(true)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-white/10 border border-white/15 text-white hover:bg-white/15 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white/50">
              <FileText className="w-3.5 h-3.5" />
              {t('Term Report', 'تقرير الفصل')}
            </button>
            <button onClick={() => setShowArchive(true)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-white/10 border border-white/15 text-white hover:bg-white/15 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white/50">
              <FileText className="w-3.5 h-3.5" />
              {t('Formation Archive', 'أرشيف التكوين')}
            </button>
          </div>
        </DashboardHero>
      )}

      {/* Gamification bar */}
      {gamification && (gamification.rank != null || gamification.totalPoints != null || gamification.badges != null) && (
        <div className="rounded-xl border border-blue-200 bg-linear-to-r from-blue-50 to-amber-50 p-5">
          <div className="flex items-center gap-2 mb-3">
            <Award className="h-5 w-5 text-blue-600" />
            <h3 className="font-semibold text-blue-800">{t('Gamification', 'الألعاب التحفيزية')}</h3>
          </div>
          <div className="grid grid-cols-3 gap-4">
            {gamification.rank != null && gamification.totalStudents != null && (
              <div className="rounded-lg bg-white/70 border border-gold-100 p-3 text-center">
                <div className="text-2xl font-bold text-blue-700">#{gamification.rank}</div>
                <div className="text-xs text-gray-500 mt-0.5">{t('Rank', 'الترتيب')} / {gamification.totalStudents}</div>
              </div>
            )}
            {gamification.totalPoints != null && (
              <button type="button" onClick={() => openDrill('xp')}
                className="rounded-lg bg-white/70 border border-gold-100 p-3 text-center transition-colors hover:bg-white"
                title={t('View XP details', '\u0639\u0631\u0636 \u062a\u0641\u0627\u0635\u064a\u0644 \u0627\u0644\u0646\u0642\u0627\u0637')}>
                <div className="text-2xl font-bold text-amber-600">{gamification.totalPoints}</div>
                <div className="text-xs text-gray-500 mt-0.5">XP</div>
                {gamification.xpToNextLevel != null && (
                  <div className="mt-1 h-1.5 rounded-full bg-gold-200/50 overflow-hidden">
                    <div className="h-full rounded-full bg-linear-to-r from-gold-400 to-blue-500" style={{ width: `${Math.min(100, ((gamification.totalPoints || 0) % 1000) / 10)}%` }} />
                  </div>
                )}
              </button>
            )}
            {gamification.badges != null && (
              <button type="button" onClick={() => openDrill('badges')}
                className="rounded-lg bg-white/70 border border-gold-100 p-3 text-center transition-colors hover:bg-white"
                title={t('View badges', '\u0639\u0631\u0636 \u0627\u0644\u0634\u0627\u0631\u0627\u062a')}>
                <div className="flex items-center justify-center gap-1 text-2xl font-bold text-purple-700">
                  <Crown className="h-5 w-5" /> {gamification.badges}
                </div>
                <div className="text-xs text-gray-500 mt-0.5">{t('Badges', 'الشارات')}</div>
              </button>
            )}
          </div>
        </div>
      )}

      {/* How Points Work — collapsible guide for parents */}
      {gamification && (
        <details className="rounded-xl border border-indigo-200 bg-linear-to-r from-indigo-50 to-blue-50 group">
          <summary className="flex items-center gap-2 px-5 py-3 cursor-pointer select-none text-sm font-semibold text-indigo-800 hover:bg-indigo-50/50 transition-colors">
            <Star className="h-4 w-4 text-indigo-600" />
            {t('How Points & XP Work', 'كيف تعمل النقاط والخبرة')}
            <ChevronRight className="h-4 w-4 text-indigo-400 ms-auto transition-transform group-open:rotate-90 rtl:rotate-180 group-open:rtl:rotate-90" />
          </summary>
          <div className="px-5 pb-4 space-y-3 text-sm text-gray-700">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-lg bg-white/70 border border-amber-100 p-3">
                <div className="font-semibold text-amber-800 text-xs mb-1">{t('Points (per session)', 'النقاط (لكل حصة)')}</div>
                <ul className="space-y-0.5 text-xs text-gray-600">
                  <li>{t('Present: 5 pts', 'حاضر: 5 نقاط')}</li>
                  <li>{t('Late: 2 pts', 'متأخر: 2 نقاط')}</li>
                  <li>{t('Excused: 1 pt', 'معذور: 1 نقطة')}</li>
                  <li>{t('Behavior: score × 2 (0-10)', 'السلوك: التقييم × 2 (0-10)')}</li>
                  <li>{t('Participation: score × 2 (0-10)', 'المشاركة: التقييم × 2 (0-10)')}</li>
                  <li>{t('Liturgy: 3 pts', 'القداس: 3 نقاط')}</li>
                </ul>
              </div>
              <div className="rounded-lg bg-white/70 border border-purple-100 p-3">
                <div className="font-semibold text-purple-800 text-xs mb-1">{t('XP (Experience)', 'الخبرة (XP)')}</div>
                <ul className="space-y-0.5 text-xs text-gray-600">
                  <li>{t('Present: +10 XP', 'حاضر: +10 خبرة')}</li>
                  <li>{t('Late: +5 XP', 'متأخر: +5 خبرة')}</li>
                  <li>{t('3+ week streak: +5 XP', 'سلسلة 3+ أسابيع: +5 خبرة')}</li>
                  <li>{t('Practice at home: +10 XP', 'التمرين في المنزل: +10 خبرة')}</li>
                  <li>{t('Badge earned: +50-800 XP', 'شارة مكتسبة: +50-800 خبرة')}</li>
                  <li>{t('Level = Total XP ÷ 100 + 1', 'المستوى = مجموع الخبرة ÷ 100 + 1')}</li>
                </ul>
              </div>
            </div>
            <p className="text-xs text-gray-500">
              {t('Tip: Encourage regular attendance and home practice to maximize both points and XP. Badges are milestones — they reward consistent effort, not perfection.',
                 'نصيحة: شجع الحضور المنتظم والتمرين المنزلي لزيادة النقاط والخبرة. الشارات هي إنجازات — تكافئ الجهد المستمر، ليس الكمال.')}
            </p>
          </div>
        </details>
      )}

      {drill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setDrill(null)}>
          <div role="dialog" aria-modal="true" className="max-h-[80vh] w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3">
              <h3 className="font-semibold text-gray-900">
                {drill === 'xp' ? t('XP History', 'سجل النقاط') : t('Earned Badges', 'الشارات المكتسبة')}
              </h3>
              <Button variant="ghost" size="sm" onClick={() => setDrill(null)} aria-label={t('Close', 'إغلاق')}><X className="h-4 w-4" /></Button>
            </div>
            <div className="max-h-[60vh] divide-y divide-gray-50 overflow-y-auto">
              {drillLoading && (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-gray-500">
                  <Loader2 className="h-4 w-4 animate-spin" /> {t('Loading…', 'جاري التحميل…')}
                </div>
              )}
              {!drillLoading && drill === 'xp' && xpItems.length === 0 && (
                <p className="py-10 text-center text-sm text-gray-500">{t('No XP activity yet.', 'لا يوجد نشاط نقاط بعد.')}</p>
              )}
              {!drillLoading && drill === 'xp' && xpItems.map(x => (
                <div key={x.id} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-gray-900">{x.description || x.type}</div>
                    <div className="text-xs text-gray-500">{new Date(x.createdAt).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' })}</div>
                  </div>
                  <span className={`shrink-0 text-sm font-bold ${x.amount >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                    {x.amount >= 0 ? '+' : ''}{x.amount}
                  </span>
                </div>
              ))}
              {!drillLoading && drill === 'badges' && badgeItems.length === 0 && (
                <p className="py-10 text-center text-sm text-gray-500">{t('No badges earned yet.', 'لم يتم كسب شارات بعد.')}</p>
              )}
              {!drillLoading && drill === 'badges' && badgeItems.map(b => (
                <div key={b.id} className="flex items-center gap-3 px-5 py-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-purple-100 text-lg">
                    {b.badge.iconUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={b.badge.iconUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <Crown className="h-5 w-5 text-purple-600" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-gray-900">
                      {lang === 'ar' && b.badge.nameAr ? b.badge.nameAr : b.badge.name}
                    </div>
                    {b.badge.description && <div className="truncate text-xs text-gray-500">{b.badge.description}</div>}
                  </div>
                  <span className="shrink-0 text-xs text-gray-500">{new Date(b.awardedAt).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short' })}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <PracticeTogetherCard childId={id as string} language={lang} />
      <LiturgySection childId={id as string} language={lang} />
      <MilestonesSection childId={id as string} language={lang} />

      <nav className="flex gap-6 overflow-x-auto border-b border-gray-200">
        {tabs.map(t => {
          const isActive = tab === t.id
          return (
            <Button key={t.id} onClick={() => setTab(t.id)}
              aria-current={isActive ? 'page' : undefined}
              variant="ghost"
              className={`flex items-center gap-2 pb-3 text-sm font-medium border-b-2 ${
                isActive ? 'border-gold-500 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}>
              <t.icon className={`h-4 w-4 ${isActive ? 'text-blue-700' : 'text-gray-500'}`} />
              {t.label}
              {t.id === 'attendance' && <span className="text-xs text-gray-500">({attendance.length})</span>}
              {t.id === 'assessments' && <span className="text-xs text-gray-500">({assessments.length})</span>}
            </Button>
          )
        })}
      </nav>

      {/* Attendance Tab */}
      {tab === 'attendance' && (
        <div className="space-y-3">
          {attendance.length === 0 ? (
            <div className="rounded-xl border border-gray-200 bg-white p-12 text-center">
              <Calendar className="mx-auto h-10 w-10 text-gray-300 mb-3" />
              <p className="text-gray-500 text-sm">{t('No attendance records yet', 'لا توجد سجلات حضور بعد')}</p>
            </div>
          ) : (
            attendance.map(r => (
              <div key={r.id} className="rounded-xl border border-gray-200 bg-white p-4 flex items-center gap-4">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gray-50 text-gray-500">
                  <Calendar className="h-5 w-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium capitalize ${STATUS_COLORS[r.status] || 'bg-gray-100 text-gray-600'}`}>
                      {r.status}
                    </span>
                    {r.levelNumber && <span className="text-xs text-gray-500">Level {r.levelNumber}</span>}
                  </div>
                  <p className="text-sm text-gray-500 mt-1">
                    {r.date ? new Date(r.date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
                     {r.homeworkStatus && r.homeworkStatus !== 'not_assigned' && <span className="ms-2">• {t('HW', 'واجب')}: {r.homeworkStatus}</span>}
                  </p>
                  {r.note && <p className="text-sm text-gray-500 mt-0.5 italic">{r.note}</p>}
                </div>
                <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                  r.status === 'present' ? 'bg-green-100 text-green-600' :
                  r.status === 'late' ? 'bg-amber-100 text-amber-600' :
                  r.status === 'absent' ? 'bg-red-100 text-red-600' :
                  'bg-gray-100 text-gray-500'
                }`}>
                  {r.status === 'present' ? <CheckCircle2 className="h-4 w-4" /> :
                   r.status === 'late' ? <Clock className="h-4 w-4" /> :
                   r.status === 'absent' ? <XCircle className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Assessments Tab */}
      {tab === 'assessments' && (
        <div className="space-y-3">
          {assessments.length === 0 ? (
            <div className="rounded-xl border border-gray-200 bg-white p-12 text-center">
              <ClipboardCheck className="mx-auto h-10 w-10 text-gray-300 mb-3" />
              <p className="text-gray-500 text-sm">{t('No assessment results yet', 'لا توجد نتائج تقييم بعد')}</p>
            </div>
          ) : (
            assessments.map(a => (
              <div key={a.id} className="rounded-xl border border-gray-200 bg-white p-4">
                <div className="flex items-start justify-between">
                  <div className="flex-1 min-w-0">
                    <h4 className="font-semibold text-gray-900">{lang === 'ar' && a.titleAr ? a.titleAr : a.title}</h4>
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-gray-500">
                      {a.subject && <span>{a.subject}</span>}
                      <span className={`font-medium ${a.passed ? 'text-green-600' : 'text-red-600'}`}>
                        {a.passed ? t('Passed', 'ناجح') : t('Not passed', 'غير ناجح')}
                      </span>
                      <span>{t('Score', 'الدرجة')}: {a.score}/{a.maxScore} ({a.percentage}%)</span>
                    </div>
                  </div>
                  <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl font-bold text-sm ${
                    a.percentage >= 80 ? 'bg-green-100 text-green-700' :
                    a.percentage >= 50 ? 'bg-amber-100 text-amber-700' :
                    'bg-red-100 text-red-700'
                  }`}>
                    {a.percentage}%
                  </div>
                </div>
                <div className="mt-2 h-2 rounded-full bg-gray-100">
                  <div className={`h-2 rounded-full ${
                    a.percentage >= 80 ? 'bg-green-500' :
                    a.percentage >= 50 ? 'bg-amber-500' : 'bg-red-500'
                  }`} style={{ width: `${a.percentage}%` }} />
                </div>
                {a.referenceRecordingUrl && (
                  <div className="mt-3">
                    <div className="text-xs text-gray-500 mb-1">
                      {a.referenceRecordingName || t('Reference recording', 'تسجيل المرجع')}
                    </div>
                    <AudioPlayer src={assetUrl(a.referenceRecordingUrl)} />
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Practice Tab */}
      {tab === 'practice' && (
        <PracticePanel childId={id as string} lang={lang} />
      )}

      {/* Progress Tab */}
      {tab === 'progress' && (
        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-xl border border-gray-200 bg-white p-5">
            <h3 className="font-semibold text-gray-900 mb-3 flex items-center gap-2">
              <Calendar className="h-4 w-4 text-gold-700" /> {t('Recent Sessions', 'الجلسات الأخيرة')}
            </h3>
            {!progress || progress.sessions.length === 0 ? (
              <p className="text-sm text-gray-500 py-4 text-center">{t('No completed sessions', 'لا توجد جلسات مكتملة')}</p>
            ) : (
              <div className="space-y-2">
                {progress.sessions.slice(0, 10).map(s => (
                  <div key={s.id} className="flex items-center gap-3 text-sm">
                    <div className="h-2 w-2 rounded-full bg-blue-500" />
                    <span className="text-gray-600">
                      {new Date(s.scheduledDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
                    </span>
                     <span className="text-gray-500 text-xs">{t('Session completed', 'تمت الجلسة')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-gray-200 bg-white p-5">
            <h3 className="font-semibold text-gray-900 mb-3 flex items-center gap-2">
              <Award className="h-4 w-4 text-gold-700" /> {t('Assessment Progress', 'تقدم التقييمات')}
            </h3>
            {!progress || progress.assessments.length === 0 ? (
              <p className="text-sm text-gray-500 py-4 text-center">{t('No graded assessments', 'لا توجد تقييمات مصححة')}</p>
            ) : (
              <div className="space-y-2">
                {progress.assessments.map(a => {
                  const totalScore = a.grades.reduce((s, g) => s + Number(g.score), 0)
                  const maxScore = a.grades.reduce((s, g) => s + Number(g.maxScore), 0)
                  const pct = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0
                  return (
                    <div key={a.id} className="flex items-center gap-3 text-sm">
                      <div className={`h-2 w-2 rounded-full ${pct >= 50 ? 'bg-green-500' : 'bg-red-500'}`} />
                      <span className="text-gray-600">Score: {pct}%</span>
                      <span className="text-gray-500 text-xs">
                        {new Date(a.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
                      </span>
                    </div>
                  )
                  })}
              </div>
            )}
          </div>
        </div>
      )}
      <TermReportModal childId={id as string} language={lang} open={showReportModal} onClose={() => setShowReportModal(false)} />
      <FormationArchiveModal childId={id as string} childName={student ? (lang === 'ar' && student.firstNameAr ? `${student.firstNameAr} ${student.lastNameAr}` : `${student.firstName} ${student.lastName}`) : ''} open={showArchive} onClose={() => setShowArchive(false)} />
    </div>
  )
}
