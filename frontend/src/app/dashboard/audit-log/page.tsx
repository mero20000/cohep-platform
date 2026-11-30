'use client'
import { Fragment, useState, useEffect, useCallback } from 'react'
import { ScrollText, ChevronDown, ChevronRight } from 'lucide-react'
import { http } from '@/lib/http-client'
import { useLanguage } from '@/lib/use-language'
import { useToast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { TableSkeleton } from '@/components/ui/skeleton'

interface AuditEntry {
  id: string
  action: string
  entityType: string
  entityId: string | null
  schoolId: string | null
  oldValues: Record<string, unknown> | null
  newValues: Record<string, unknown> | null
  metadata: Record<string, unknown> | null
  createdAt: string
  user: { id: string; firstName: string; lastName: string; email: string } | null
  school: { name: string } | null
}

interface AuditPage {
  items: AuditEntry[]
  total: number
  page: number
  limit: number
}

const LIMIT = 25

// Actions the platform records for super admin and admin work. Unknown actions still render (as their raw key).
const ACTION_LABELS: Record<string, { en: string; ar: string; tone: 'green' | 'red' | 'blue' | 'amber' }> = {
  'registration.approve': { en: 'Registration approved', ar: 'الموافقة على تسجيل', tone: 'green' },
  'registration.reject': { en: 'Registration rejected', ar: 'رفض تسجيل', tone: 'red' },
  'registration.update': { en: 'Registration edited', ar: 'تعديل تسجيل', tone: 'blue' },
  'registration.delete': { en: 'Registration deleted', ar: 'حذف تسجيل', tone: 'red' },
  'user.password_reset_requested': { en: 'Password reset link sent', ar: 'إرسال رابط إعادة كلمة المرور', tone: 'amber' },
  'user.create': { en: 'User created', ar: 'إنشاء مستخدم', tone: 'green' },
  'user.update': { en: 'User edited', ar: 'تعديل مستخدم', tone: 'blue' },
  'user.delete': { en: 'User deleted', ar: 'حذف مستخدم', tone: 'red' },
  'user.bulk_delete': { en: 'Users deleted (bulk)', ar: 'حذف مستخدمين (جماعي)', tone: 'red' },
  'user.bulk_deactivate': { en: 'Users deactivated (bulk)', ar: 'تعطيل مستخدمين (جماعي)', tone: 'amber' },
  'user.bulk_activate': { en: 'Users activated (bulk)', ar: 'تفعيل مستخدمين (جماعي)', tone: 'green' },
  'user.role_assign': { en: 'Role assigned', ar: 'تعيين دور', tone: 'amber' },
  'user.role_remove': { en: 'Role removed', ar: 'إزالة دور', tone: 'amber' },
  'role.permissions_update': { en: 'Role permissions changed', ar: 'تغيير صلاحيات الدور', tone: 'amber' },
  'church.create': { en: 'Church created', ar: 'إنشاء كنيسة', tone: 'green' },
  'church.update': { en: 'Church edited', ar: 'تعديل كنيسة', tone: 'blue' },
  'church.delete': { en: 'Church deleted', ar: 'حذف كنيسة', tone: 'red' },
  'school.create': { en: 'School created', ar: 'إنشاء مدرسة', tone: 'green' },
  'school.update': { en: 'School edited', ar: 'تعديل مدرسة', tone: 'blue' },
  'school.delete': { en: 'School deleted', ar: 'حذف مدرسة', tone: 'red' },
  'school.config_update': { en: 'School setting changed', ar: 'تغيير إعداد مدرسة', tone: 'blue' },
}

const TONES: Record<string, string> = {
  green: 'bg-green-50 text-green-700',
  red: 'bg-red-50 text-red-700',
  blue: 'bg-blue-50 text-blue-700',
  amber: 'bg-amber-50 text-amber-700',
  gray: 'bg-gray-100 text-gray-600',
}

export default function AuditLogPage() {
  const { toast } = useToast()
  const lang = useLanguage()
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en)
  const [data, setData] = useState<AuditPage>({ items: [], total: 0, page: 1, limit: LIMIT })
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [action, setAction] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params: Record<string, string> = { page: String(page), limit: String(LIMIT) }
      if (action) params.action = action
      setData(await http.get<AuditPage>('/admin/audit-logs', params))
    } catch (e: any) {
      toast('error', t('Failed to load audit log', 'فشل تحميل سجل التدقيق'), e?.message || '')
      setData({ items: [], total: 0, page: 1, limit: LIMIT })
    }
    setLoading(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, action, toast, lang])

  useEffect(() => { void load() }, [load])

  const totalPages = Math.max(1, Math.ceil(data.total / LIMIT))
  const actorName = (e: AuditEntry) => (e.user ? `${e.user.firstName} ${e.user.lastName}`.trim() || e.user.email : t('System', 'النظام'))
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })
  const hasDetails = (e: AuditEntry) => !!(e.oldValues || e.newValues || e.metadata)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('Audit Log', 'سجل التدقيق')}</h1>
          <p className="text-sm text-gray-500">
            {data.total} {t('recorded actions', 'إجراء مسجل')}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-600">
          <span>{t('Action', 'الإجراء')}</span>
          <select
            value={action}
            onChange={e => { setPage(1); setAction(e.target.value) }}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900"
          >
            <option value="">{t('All actions', 'كل الإجراءات')}</option>
            {Object.entries(ACTION_LABELS).map(([key, l]) => (
              <option key={key} value={key}>{lang === 'ar' ? l.ar : l.en}</option>
            ))}
          </select>
        </label>
      </div>

      {loading ? (
        <div className="px-4 py-16"><TableSkeleton rows={8} cols={4} /></div>
      ) : data.items.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-gray-200 bg-white py-16">
          <ScrollText className="h-12 w-12 text-gray-300" />
          <p className="mt-3 text-sm text-gray-500">{t('No audit entries yet', 'لا توجد سجلات بعد')}</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-100 bg-gray-50/80">
                <th className="w-8 px-2 py-3" />
                <th className="px-4 py-3 text-start text-xs font-medium uppercase tracking-wider text-gray-500">{t('When', 'التوقيت')}</th>
                <th className="px-4 py-3 text-start text-xs font-medium uppercase tracking-wider text-gray-500">{t('Who', 'المنفذ')}</th>
                <th className="px-4 py-3 text-start text-xs font-medium uppercase tracking-wider text-gray-500">{t('Action', 'الإجراء')}</th>
                <th className="hidden md:table-cell px-4 py-3 text-start text-xs font-medium uppercase tracking-wider text-gray-500">{t('School', 'المدرسة')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {data.items.map(e => {
                const label = ACTION_LABELS[e.action]
                const open = expanded === e.id
                return (
                  <Fragment key={e.id}>
                    <tr className="transition-colors hover:bg-gray-50/50">
                      <td className="px-2 py-3">
                        {hasDetails(e) && (
                          <button
                            type="button"
                            onClick={() => setExpanded(open ? null : e.id)}
                            aria-expanded={open}
                            aria-label={open ? t('Hide details', 'إخفاء التفاصيل') : t('Show details', 'عرض التفاصيل')}
                            className="rounded p-1 text-gray-500 hover:bg-gray-100"
                          >
                            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4 rtl:rotate-180" />}
                          </button>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-sm text-gray-600">{fmt(e.createdAt)}</td>
                      <td className="px-4 py-3 text-sm text-gray-900">
                        <div className="font-medium">{actorName(e)}</div>
                        {e.user?.email && <div className="text-xs text-gray-500">{e.user.email}</div>}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${TONES[label?.tone ?? 'gray']}`}>
                          {label ? (lang === 'ar' ? label.ar : label.en) : e.action}
                        </span>
                      </td>
                      <td className="hidden md:table-cell px-4 py-3 text-sm text-gray-600">{e.school?.name ?? '—'}</td>
                    </tr>
                    {open && (
                      <tr className="bg-gray-50/60">
                        <td />
                        <td colSpan={4} className="px-4 py-3">
                          <dl className="grid gap-3 text-xs sm:grid-cols-3">
                            {([
                              [t('Before', 'قبل'), e.oldValues],
                              [t('After', 'بعد'), e.newValues],
                              [t('Details', 'تفاصيل'), e.metadata],
                            ] as const).map(([title, value]) =>
                              value ? (
                                <div key={title}>
                                  <dt className="mb-1 font-medium text-gray-500">{title}</dt>
                                  <dd>
                                    <pre dir="ltr" className="overflow-x-auto rounded-lg border border-gray-200 bg-white p-2 text-gray-800">{JSON.stringify(value, null, 2)}</pre>
                                  </dd>
                                </div>
                              ) : null,
                            )}
                          </dl>
                          <p className="mt-2 text-xs text-gray-500" dir="ltr">
                            {e.entityType}{e.entityId ? ` · ${e.entityId}` : ''}
                          </p>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-gray-100 px-4 py-3">
              <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="text-gray-600 disabled:opacity-30">{t('Previous', 'السابق')}</Button>
              <span className="text-sm text-gray-500">{t('Page', 'صفحة')} {page} / {totalPages}</span>
              <Button variant="ghost" size="sm" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} className="text-gray-600 disabled:opacity-30">{t('Next', 'التالي')}</Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
