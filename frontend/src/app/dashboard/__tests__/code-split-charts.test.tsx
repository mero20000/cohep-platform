import { readFileSync } from 'fs'
import path from 'path'
import { render, screen } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { AnalyticsSection, AttendanceChartSection } from '../_components/dashboard-charts'
import { EMPTY_STATS } from '../_components/dashboard-shared'

vi.mock('@/lib/use-language', () => ({
  useLanguage: () => 'en',
}))

const src = (rel: string) => readFileSync(path.resolve(process.cwd(), 'src', rel), 'utf8')

// Static `import ... from 'x'` statements (multi-line safe), ignoring dynamic import('x').
const staticImportsOf = (code: string) =>
  Array.from(code.matchAll(/^import\s[^;]*?from\s+['"]([^'"]+)['"]/gms)).map(m => m[1])

describe('/dashboard code-splitting', () => {
  it('dashboard-client does not statically import recharts or the charts module', () => {
    const code = src('app/dashboard/dashboard-client.tsx')
    const imports = staticImportsOf(code)
    expect(imports).not.toContain('recharts')
    expect(imports).not.toContain('@/components/ui/animated-chart-tooltip')
    expect(imports).not.toContain('./_components/dashboard-charts')
    expect(code).toContain("import('./_components/dashboard-charts')")
  })

  it('the shared module stays free of recharts and of dashboard-client (no cycle)', () => {
    const imports = staticImportsOf(src('app/dashboard/_components/dashboard-shared.tsx'))
    expect(imports).not.toContain('recharts')
    expect(imports.some(i => i.includes('dashboard-client'))).toBe(false)
    const chartImports = staticImportsOf(src('app/dashboard/_components/dashboard-charts.tsx'))
    expect(chartImports.some(i => i.includes('dashboard-client'))).toBe(false)
  })

  it('curriculum page loads CalendarView (FullCalendar) on demand', () => {
    const code = src('app/dashboard/curriculum/page.tsx')
    const imports = staticImportsOf(code)
    expect(imports).not.toContain('@/components/curriculum/calendar-view')
    expect(imports.some(i => i.startsWith('@fullcalendar'))).toBe(false)
    expect(code).toContain("import('@/components/curriculum/calendar-view')")
  })
})

describe('dashboard-charts sections', () => {
  it('AttendanceChartSection shows the skeleton while the first load is pending', () => {
    const { container } = render(<AttendanceChartSection stats={null} loading />)
    expect(container.querySelector('.h-48')).not.toBeNull()
  })

  it('AttendanceChartSection shows the empty state when no week has a rate', () => {
    render(<AttendanceChartSection stats={EMPTY_STATS} loading={false} />)
    expect(screen.getByText('No attendance recorded in the last 8 weeks')).toBeInTheDocument()
  })

  it('AnalyticsSection renders nothing for a school with no level or grade data', () => {
    const { container } = render(<AnalyticsSection stats={EMPTY_STATS} loading={false} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('AnalyticsSection renders its chart cards when data exists', () => {
    render(
      <AnalyticsSection
        stats={{ ...EMPTY_STATS, studentsPerLevel: [{ levelName: 'L1', count: 3 }], gradeDistribution: [{ grade: 'A', count: 2 }] }}
        loading={false}
      />,
    )
    expect(screen.getByText('Students per Level')).toBeInTheDocument()
    expect(screen.getByText('Grade Distribution')).toBeInTheDocument()
    expect(screen.getByText('A (2)')).toBeInTheDocument()
  })
})
