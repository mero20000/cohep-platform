// Types and helpers shared by dashboard-client and the lazily loaded
// dashboard-charts module. Kept separate so neither imports the other.

interface GradeDistItem { grade: string; count: number }
interface StudentsPerLevel { levelName: string; count: number }
interface StudentsByStatus { status: string; count: number }
interface AssessmentStatItem { gradedCount: number; passCount: number; passRate: number; avgGradeScore: number; recent: { windowDays: number; gradedCount: number; passRate: number | null } }
interface AssessmentsByStatus { status: string; count: number }
interface RecentGrade { id: string; studentName: string; studentPhotoUrl: string | null; assessmentTitle: string; assessmentId: string; score: number; maxScore: number; passed: boolean; gradedAt: string }

interface AttendanceTrendPoint { weekStart: string; rate: number | null; decided: number }
export interface DashboardData {
 totalStudents: number; totalLevels: number; totalLessons: number; totalAllocations: number;
 totalChurches: number; totalUsers: number; totalBadges: number; activeStudents: number;
 publishedAssessments: number; totalAssessments: number;
 /** Last 7 days; null = no class was held (shown as a dash, never 0%). */
 attendanceRate: number | null; attendancePrevRate: number | null; attendanceTarget?: number; attendanceTrend: AttendanceTrendPoint[]; studentsAtRisk: number;
 completedSessions: number; gradeDistribution: GradeDistItem[]; studentsPerLevel: StudentsPerLevel[];
 studentsByStatus: StudentsByStatus[]; studentsWithoutGrade: number;
 assessmentsByStatus: AssessmentsByStatus[]; assessmentStats: AssessmentStatItem;
 recentGrades: RecentGrade[]; recentActivity: ActivityItem[];
 upcomingSessions: UpcomingSession[]; topStudents: TopStudent[];
 school: { name: string; nameAr: string; logoUrl: string | null } | null
}

interface ActivityItem { id: string; action: string; entityType: string; createdAt: string; user?: { firstName: string; lastName: string } | null }
interface UpcomingSession { id: string; scheduledDate: string; status: string; level: { name: string; number?: number } | null; group: { id: string; name: string } | null; servant: { firstName: string; lastName: string } | null }
interface TopStudent { rank: number; id: string; firstName: string; lastName: string; photoUrl: string | null; level: number; levelName: string; xp: number; badgeCount: number }

export const EMPTY_STATS: DashboardData = {
 totalStudents: 0, totalLevels: 0, totalLessons: 0, totalAllocations: 0,
 totalChurches: 0, totalUsers: 0, totalBadges: 0, activeStudents: 0,
 publishedAssessments: 0, totalAssessments: 0, attendanceRate: null, attendancePrevRate: null, attendanceTrend: [], studentsAtRisk: 0,
 completedSessions: 0, gradeDistribution: [], studentsPerLevel: [],
 studentsByStatus: [], studentsWithoutGrade: 0, assessmentsByStatus: [],
 assessmentStats: { gradedCount: 0, passCount: 0, passRate: 0, avgGradeScore: 0, recent: { windowDays: 90, gradedCount: 0, passRate: null } },
 recentGrades: [], recentActivity: [], upcomingSessions: [], topStudents: [],
 school: null,
}

export function SectionFallback({ height = 'h-48' }: { height?: string }) {
  return (
   <div className={`rounded-xl border border-(--hymn-border) bg-(--hymn-surface) p-5 ${height}`}>
    <div className="h-4 w-32 bg-gray-200 rounded mb-4 animate-pulse" />
    <div className="space-y-3 animate-pulse">
     <div className="h-3 w-full bg-gray-100 rounded" />
     <div className="h-3 w-3/4 bg-gray-100 rounded" />
     <div className="h-3 w-5/6 bg-gray-100 rounded" />
    </div>
   </div>
  )
}
