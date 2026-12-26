'use client'

// recharts lives only in this module so /dashboard can load it on demand
// (management view only). Parent and ministry users never download it.
import { useState } from 'react'
import { motion, AnimatePresence, useReducedMotion } from 'motion/react'
import { Zap } from 'lucide-react'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell, PieChart, Pie, Sector, ReferenceLine } from 'recharts'
import { AnimatedChartTooltip } from '@/components/ui/animated-chart-tooltip'
import { EmptyState } from '@/components/ui/empty-state'
import { AccessibleChart } from '@/components/ui/accessible-chart'
import { useLanguage } from '@/lib/use-language'
import { EMPTY_STATS, SectionFallback, type DashboardData } from './dashboard-shared'

function TrendTooltip({ active, payload, lang }: { active?: boolean; payload?: Array<{ payload: { label: string; rate: number | null; decided: number } }>; lang: string }) {
  const point = active && payload && payload.length > 0 ? payload[0].payload : null
  if (!point || point.rate === null) return null
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 shadow-lg">
      <p className="text-xs font-medium text-gray-500 mb-1">{lang === 'ar' ? `7 أيام تبدأ ${point.label}` : `7 days from ${point.label}`}</p>
      <p className="text-sm font-semibold text-gray-900">{point.rate}%</p>
      <p className="text-xs text-gray-500">{lang === 'ar' ? `${point.decided} سجل حضور` : `${point.decided} marked`}</p>
    </div>
  )
}

/** Attendance rate for each of the last 8 rolling 7-day windows (not record counts). */
export function AttendanceChartSection({ stats, loading }: { stats: DashboardData | null; loading: boolean }) {
  const lang = useLanguage()
  const reduce = useReducedMotion()
  if (loading && !stats) return <SectionFallback />
  const s = stats ?? EMPTY_STATS
  const trend = s.attendanceTrend ?? []
  const hasData = trend.some(p => p.rate !== null)
  if (!hasData) {
    return (
      <div className="p-5">
        <EmptyState size="sm" title={lang === 'ar' ? 'لم يُسجَّل حضور في آخر 8 أسابيع' : 'No attendance recorded in the last 8 weeks'} />
      </div>
    )
  }

  const dayLocale = lang === 'ar' ? 'ar-EG' : 'en-GB'
  const data = trend.map(p => ({
    label: new Date(`${p.weekStart}T12:00:00`).toLocaleDateString(dayLocale, { day: 'numeric', month: 'short' }),
    rate: p.rate,
    decided: p.decided,
  }))
  const target = s.attendanceTarget ?? 80
  const latest = trend[trend.length - 1]
  const previous = trend[trend.length - 2]
  const change = latest.rate !== null && previous.rate !== null ? latest.rate - previous.rate : null
  const GOLD = '#c9a030'
  const BLUE = '#93c5fd'

  return (
    <div className="p-5">
      <AccessibleChart className="h-64"
        label={lang === 'ar'
          ? `نسبة الحضور لآخر 8 أسابيع. الأحدث: ${latest.rate === null ? 'لا بيانات' : latest.rate + '٪'}`
          : `Attendance rate for the last 8 weeks. Latest: ${latest.rate === null ? 'no data' : latest.rate + '%'}`}
        headers={lang === 'ar' ? ['بداية الفترة (7 أيام)', 'نسبة الحضور', 'عدد السجلات'] : ['7 days from', 'Attendance rate', 'Records counted']}
        rows={data.map(d => [d.label, d.rate === null ? null : `${d.rate}%`, d.decided])}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
            <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#6b7280' }} axisLine={false} tickLine={false} />
            <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v: number) => `${v}%`} tick={{ fontSize: 12, fill: '#6b7280' }} axisLine={false} tickLine={false} />
            <Tooltip cursor={{ fill: 'rgba(59,130,246,0.08)' }} content={<TrendTooltip lang={lang} />} />
            <ReferenceLine y={target} stroke="#059669" strokeDasharray="4 4" ifOverflow="extendDomain" />
            <Bar dataKey="rate" radius={[8, 8, 0, 0]} isAnimationActive={!reduce} animationDuration={800} animationEasing="ease-out">
              {data.map((_, i) => <Cell key={i} fill={i === data.length - 1 ? GOLD : BLUE} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </AccessibleChart>
      <div className="mt-4 flex items-center justify-between text-xs text-gray-600 border-t border-gray-100 pt-3">
        <span className="flex items-center gap-1"><Zap className="h-3 w-3 text-gold-400" aria-hidden="true" />
          {lang === 'ar' ? 'آخر 7 أيام:' : 'Last 7 days:'} <strong className="text-gray-900">{latest.rate === null ? '—' : `${latest.rate}%`}</strong>
          <span className="text-gray-500">· {lang === 'ar' ? `الهدف ${target}٪ (الخط المتقطع)` : `target ${target}% (dashed line)`}</span>
        </span>
        {change !== null && change !== 0 && (
          <span className={`font-semibold px-2 py-0.5 rounded-full ${change > 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>
            {change > 0 ? '▲' : '▼'} {Math.abs(change)} {lang === 'ar' ? 'عن الأسبوع السابق' : 'vs previous 7 days'}
          </span>
        )}
      </div>
    </div>
  )
}

export function AnalyticsSection({ stats, loading }: { stats: DashboardData | null; loading: boolean }) {
  const lang = useLanguage()
  const reduce = useReducedMotion()
  const [hoveredBar, setHoveredBar] = useState<number | null>(null)
  const [hoveredPie, setHoveredPie] = useState<number | null>(null)
  if (loading && !stats) return <SectionFallback />
  const s = stats ?? EMPTY_STATS
  const perLevel = (s.studentsPerLevel ?? []).map(p => ({ name: p.levelName, count: p.count }))
  const gradeDist = (s.gradeDistribution ?? []).map(g => ({ name: g.grade, value: g.count }))
  const perLevelKey = JSON.stringify(perLevel)
  const gradeDistKey = JSON.stringify(gradeDist)
  if (!perLevel.length && !gradeDist.length) return null

  const PALETTE = ['#3b82f6', '#c9a030', '#10b981', '#8b5cf6', '#ef4444', '#f59e0b', '#06b6d4', '#ec4899']

  const renderActiveShape = (props: any) => {
    const { cx, cy, innerRadius, outerRadius, startAngle, endAngle, fill, payload, percent, value, index } = props
    const isActive = hoveredPie === index
    const radius = isActive ? outerRadius + 4 : outerRadius
    return (
      <g>
        <Sector
          cx={cx} cy={cy}
          innerRadius={innerRadius}
          outerRadius={radius}
          startAngle={startAngle}
          endAngle={endAngle}
          fill={fill}
        />
        {isActive && (
          <text x={cx} y={cy} textAnchor="middle" dominantBaseline="central" className="text-lg font-bold fill-gray-900">
            {value}
          </text>
        )}
      </g>
    )
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {perLevel.length > 0 && (
        <div className="rounded-xl border border-gray-200/60 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-(--hymn-border) bg-(--hymn-surface-header)">
            <h3 className="font-semibold text-gray-900">{lang === 'ar' ? 'الطلاب حسب المستوى' : 'Students per Level'}</h3>
          </div>
          <div className="p-5 h-64">
            <AnimatePresence mode="wait">
              <motion.div
                key={perLevelKey}
                initial={reduce ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={reduce ? undefined : { opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="h-full"
              >
                <AccessibleChart className="h-full"
                  label={lang === 'ar' ? 'عدد الطلاب في كل مستوى' : 'Number of students in each level'}
                  headers={lang === 'ar' ? ['المستوى', 'الطلاب'] : ['Level', 'Students']}
                  rows={perLevel.map(p => [p.name, p.count])}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart key={`perLevel-${perLevelKey}`} data={perLevel} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e7eb" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#6b7280' }} axisLine={false} tickLine={false} interval={0} angle={-15} textAnchor="end" height={50} />
                    <YAxis tick={{ fontSize: 12, fill: '#6b7280' }} axisLine={false} tickLine={false} allowDecimals={false} />
                    <Tooltip
                      cursor={{ fill: 'rgba(59,130,246,0.08)' }}
                      content={<AnimatedChartTooltip />}
                    />
                    <Bar
                      dataKey="count"
                      name={lang === 'ar' ? 'الطلاب' : 'students'}
                      radius={[8, 8, 0, 0]}
                      isAnimationActive={!reduce}
                      animationDuration={800}
                      animationEasing="ease-out"
                      onMouseEnter={reduce ? undefined : (_: any, index: number) => setHoveredBar(index)}
                      onMouseLeave={reduce ? undefined : () => setHoveredBar(null)}
                    >
                      {perLevel.map((_, i) => (
                        <Cell
                          key={i}
                          fill={PALETTE[i % PALETTE.length]}
                          opacity={hoveredBar === null || hoveredBar === i ? 1 : 0.5}
                          style={{ transition: 'opacity 0.2s ease' }}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
                </AccessibleChart>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      )}
      {gradeDist.length > 0 && (
        <div className="rounded-xl border border-gray-200/60 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-(--hymn-border) bg-(--hymn-surface-header)">
            <h3 className="font-semibold text-gray-900">{lang === 'ar' ? 'توزيع الدرجات' : 'Grade Distribution'}</h3>
          </div>
          <div className="p-5 h-64">
            <AnimatePresence mode="wait">
              <motion.div
                key={gradeDistKey}
                initial={reduce ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={reduce ? undefined : { opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="h-full"
              >
                <AccessibleChart className="h-full"
                  label={lang === 'ar' ? 'توزيع الدرجات' : 'Distribution of grades'}
                  headers={lang === 'ar' ? ['الدرجة', 'العدد'] : ['Grade', 'Count']}
                  rows={gradeDist.map(g => [g.name, g.value])}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      key={`gradeDist-${gradeDistKey}`}
                      data={gradeDist}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={50}
                      outerRadius={80}
                      paddingAngle={2}
                      isAnimationActive={!reduce}
                      animationBegin={reduce ? 0 : 200}
                      animationDuration={reduce ? 0 : 800}
                      animationEasing="ease-out"
                      shape={renderActiveShape}
                      onMouseEnter={reduce ? undefined : (_: any, index: number) => setHoveredPie(index)}
                      onMouseLeave={reduce ? undefined : () => setHoveredPie(null)}
                    >
                      {gradeDist.map((_, i) => (
                        <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e5e7eb', fontSize: 12 }} />
                  </PieChart>
                </ResponsiveContainer>
                </AccessibleChart>
              </motion.div>
            </AnimatePresence>
            <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 mt-1">
              {gradeDist.map((g, i) => (
                <motion.div
                  key={g.name}
                  initial={reduce ? false : { opacity: 0, y: 8 }}
                  animate={reduce ? undefined : { opacity: 1, y: 0 }}
                  transition={reduce ? undefined : { delay: 0.4 + i * 0.04, duration: 0.3 }}
                  className="flex items-center gap-1.5 text-xs text-gray-500"
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: PALETTE[i % PALETTE.length] }} />
                  {g.name} ({g.value})
                </motion.div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
