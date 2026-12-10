import { Injectable, ForbiddenException, NotFoundException, BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { SchoolResolver } from '../../common/utils/school-resolver';
import { getCopticContext } from '../../common/utils/coptic-calendar';
import { scoreOnTotalScale, submissionScore } from '../assessments/assessment-attempts';
import { localToday, studentBirthdayWindow } from '../../common/utils/birthday';
import { attendanceRate as calcAttendanceRate, rateFromCounts } from '../attendance/attendance-metrics';
import { loadAttendanceTrend } from '../attendance/attendance-trend';
import { loadAttendanceTarget } from '../reports/attendance-target';
import { findAtRiskStudents } from '../attendance/absence-risk';
import { getValidatedUser } from '../../common/validated-user';

/** How long a ticked follow-up stays ticked before the student resurfaces. */
const FOLLOW_UP_DONE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Roles that may see and greet the whole school's birthdays. */
const BIRTHDAY_SCHOOL_ROLES = ['super_admin', 'admin', 'principal'];

/** Birthdays shown from this many days ago to this many days ahead. */
const BIRTHDAY_WINDOW_DAYS = 7;

@Injectable()
export class DashboardService {
  constructor(
    private prisma: PrismaService,
    private schoolResolver: SchoolResolver,
  ) {}

  async getStats(schoolId: string) {
    const resolvedId = await this.schoolResolver.resolve(schoolId);
    const where = { deletedAt: null as any };

    const [
      totalStudents, totalLevels, totalLessons, totalAllocations,
      totalChurches, totalUsers, totalBadgesEarned,
      completedSessions, totalSessions,
      activeStudents, publishedAssessments, totalAssessments,
    ] = await Promise.all([
      this.prisma.student.count({ where: { schoolId: resolvedId, ...where } }),
      this.prisma.level.count({ where: { schoolId: resolvedId, ...where } }),
      this.prisma.lesson.count({ where: { schoolId: resolvedId, ...where } }),
      this.prisma.curriculumAllocation.count({ where: { academicYear: { schoolId: resolvedId } } }),
      this.prisma.church.count({ where: { deletedAt: null, isActive: true } }),
      this.prisma.user.count({ where: { schoolId: resolvedId, ...where } }),
      this.prisma.studentBadge.count({ where: { student: { schoolId: resolvedId, deletedAt: null } } }),
      this.prisma.attendanceSession.count({ where: { schoolId: resolvedId, type: 'class', status: 'completed', deletedAt: null } }),
      this.prisma.attendanceSession.count({ where: { schoolId: resolvedId, type: 'class', deletedAt: null } }),
      this.prisma.student.count({ where: { schoolId: resolvedId, status: 'active', ...where } }),
      this.prisma.assessment.count({ where: { schoolId: resolvedId, status: 'published', deletedAt: null } }),
      this.prisma.assessment.count({ where: { schoolId: resolvedId, deletedAt: null } }),
    ]);

    // Second wave: everything below depends only on resolvedId, so it runs in one Promise.all rather than
    // ~16 sequential round trips. Kept separate from the 12 counts above so no more than ~15 queries are in
    // flight per request. The start-of-day bound for upcoming sessions is computed first, as before.
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [
      attendanceTrend, atRiskMap, attendanceTarget,
      gradeGroups, gradeRows, levelGroups, studentsWithoutGrade, statusGroups,
      gradedSubmissions, recentGrades, studentsByStatus,
      recentActivity, upcomingSessions, top, school,
    ] = await Promise.all([
      // Attendance headline: the last 7 days against the 7 before, plus an 8-week trend, from one query.
      // This used to count only today's records, which reads 0% on every day without class, and the chart
      // beneath it showed record counts rather than rates. A null rate means "no roll was taken in that
      // window": the UI shows a dash, never 0%.
      loadAttendanceTrend(this.prisma, resolvedId),
      findAtRiskStudents(this.prisma, resolvedId),
      loadAttendanceTarget(this.prisma, resolvedId),
      // Grade distribution — students grouped by gradeId
      this.prisma.student.groupBy({
        by: ['gradeId'],
        where: { schoolId: resolvedId, deletedAt: null, gradeId: { not: null } },
        _count: { id: true },
      }),
      this.prisma.schoolGrade.findMany({
        where: { schoolId: resolvedId, deletedAt: null },
        select: { id: true, name: true, orderIndex: true },
      }),
      // Students per level
      this.prisma.student.groupBy({
        by: ['levelId'],
        where: { schoolId: resolvedId, deletedAt: null },
        _count: { id: true },
      }),
      // Students without grade
      this.prisma.student.count({
        where: { schoolId: resolvedId, deletedAt: null, gradeId: null },
      }),
      // Assessment status breakdown
      this.prisma.assessment.groupBy({
        by: ['status'],
        where: { schoolId: resolvedId, deletedAt: null },
        _count: { id: true },
      }),
      // Grading stats. An auto-completed submission has per-question grades and no overall
      // row, so every completed submission with any grade counts. A top-level select keeps the
      // unread submission scalars (submissionContent, metadata, ...) off the wire.
      this.prisma.assessmentSubmission.findMany({
        where: {
          assessment: { schoolId: resolvedId, deletedAt: null },
          status: 'completed',
          grades: { some: {} },
        },
        select: {
          grades: { select: { questionId: true, score: true, maxScore: true, createdAt: true } },
          assessment: { select: { passingScore: true, totalPoints: true } },
        },
      }),
      // Recent grading activity (last 10)
      this.prisma.grade.findMany({
        where: {
          submission: { assessment: { schoolId: resolvedId } },
          questionId: null,
          gradedBy: { not: 'system' },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: {
          submission: {
            select: {
              assessment: { select: { id: true, title: true, passingScore: true } },
              student: { select: { id: true, firstName: true, lastName: true, photoUrl: true } },
            },
          },
        },
      }),
      // Students by status
      this.prisma.student.groupBy({
        by: ['status'],
        where: { schoolId: resolvedId, deletedAt: null },
        _count: { id: true },
      }),
      this.prisma.auditLog.findMany({
        where: { schoolId: resolvedId },
        orderBy: { createdAt: 'desc' }, take: 10,
        include: { user: { select: { firstName: true, lastName: true } } },
      }),
      this.prisma.attendanceSession.findMany({
        where: {
          schoolId: resolvedId,
          type: 'class',
          deletedAt: null,
          status: 'scheduled',
          scheduledDate: { gte: startOfToday },
        },
        orderBy: { scheduledDate: 'asc' }, take: 5,
        include: { level: true, group: { select: { id: true, name: true } }, servant: { select: { firstName: true, lastName: true } } },
      }),
      this.prisma.xPTransaction.groupBy({
        by: ['studentId'],
        where: { student: { schoolId: resolvedId, deletedAt: null } },
        _sum: { amount: true },
        orderBy: { _sum: { amount: 'desc' } },
        take: 5,
      }),
      this.prisma.school.findUnique({
        where: { id: resolvedId },
        select: { name: true, nameAr: true, logoUrl: true },
      }),
    ]);

    // Third wave: lookups keyed by the second wave's results. The level lookup is by id only (no deletedAt
    // or schoolId filter) so a soft-deleted level still shows its name. Top students are fetched in one
    // query and their badges counted in one groupBy, instead of two queries per student.
    const levelIds = levelGroups.map(g => g.levelId);
    const topIds = top.map(t => t.studentId);
    const [levels, topStudentRows, topBadgeGroups] = await Promise.all([
      this.prisma.level.findMany({
        where: { id: { in: levelIds } },
        select: { id: true, name: true },
      }),
      topIds.length
        ? this.prisma.student.findMany({
          where: { id: { in: topIds }, deletedAt: null },
          select: { id: true, firstName: true, lastName: true, photoUrl: true, level: { select: { number: true, name: true } } },
        })
        : Promise.resolve([]),
      topIds.length
        ? this.prisma.studentBadge.groupBy({
          by: ['studentId'],
          where: { studentId: { in: topIds } },
          _count: { _all: true },
        })
        : Promise.resolve([]),
    ]);

    const attendanceRate = attendanceTrend[attendanceTrend.length - 1].rate;
    const attendancePrevRate = attendanceTrend[attendanceTrend.length - 2].rate;
    const studentsAtRisk = atRiskMap.size;

    const gradeNameMap = new Map(gradeRows.map(g => [g.id, g.name]));
    const gradeOrderMap = new Map(gradeRows.map(g => [g.id, g.orderIndex]));
    const gradeDistribution = [...gradeGroups]
      .sort((a, b) => (gradeOrderMap.get(a.gradeId!) ?? Number.MAX_SAFE_INTEGER) - (gradeOrderMap.get(b.gradeId!) ?? Number.MAX_SAFE_INTEGER))
      .map(g => ({
        grade: gradeNameMap.get(g.gradeId!) ?? 'Unknown',
        count: g._count.id,
      }));

    const levelMap = new Map(levels.map(l => [l.id, l.name]));
    const studentsPerLevel = levelGroups.map(g => ({
      levelName: levelMap.get(g.levelId) || 'Unknown',
      count: g._count.id,
    }));

    const assessmentsByStatus = statusGroups.map(g => ({
      status: g.status,
      count: g._count.id,
    }));

    const gradedCount = gradedSubmissions.length;
    let passCount = 0;
    const allScores: number[] = [];
    for (const sub of gradedSubmissions) {
      const totalPoints = Number(sub.assessment.totalPoints);
      const { earned, max } = submissionScore(sub.grades, totalPoints);
      if (scoreOnTotalScale(earned, max, totalPoints) >= Number(sub.assessment.passingScore)) {
        passCount++;
      }
      if (earned > 0) allScores.push(earned);
    }
    const passRate = gradedCount > 0 ? Math.round((passCount / gradedCount) * 100) : 0;

    // The all-time pass rate lets one old weak term drag a good one down, so the headline uses the last 90 days
    // (by when the grade was given). null when nothing was graded in that window. A servant's overall grade
    // dates the mark; an auto-completed submission has none, so its auto-grades (written on completion) do.
    const recentSince = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    let recentGraded = 0;
    let recentPassed = 0;
    for (const sub of gradedSubmissions) {
      const dated = sub.grades.find(g => g.questionId === null) ?? sub.grades[0];
      if (!dated || dated.createdAt < recentSince) continue;
      recentGraded++;
      const totalPoints = Number(sub.assessment.totalPoints);
      const { earned, max } = submissionScore(sub.grades, totalPoints);
      if (scoreOnTotalScale(earned, max, totalPoints) >= Number(sub.assessment.passingScore)) recentPassed++;
    }
    const passRateRecent = recentGraded > 0 ? Math.round((recentPassed / recentGraded) * 100) : null;
    const avgGradeScore = allScores.length
      ? Math.round(allScores.reduce((a, b) => a + b, 0) / allScores.length)
      : 0;

    // Top students in XP order. rank is the position in the XP ranking, so a missing (soft-deleted) student
    // leaves a gap rather than shifting everyone below up.
    const topStudentMap = new Map(topStudentRows.map(s => [s.id, s] as const));
    const badgeCountMap = new Map(topBadgeGroups.map(g => [g.studentId, g._count._all] as const));
    const topStudents: any[] = [];
    top.forEach((entry, i) => {
      const student = topStudentMap.get(entry.studentId);
      if (!student) return;
      topStudents.push({
        rank: i + 1,
        id: student.id,
        firstName: student.firstName,
        lastName: student.lastName,
        photoUrl: student.photoUrl,
        level: student.level?.number,
        levelName: student.level?.name,
        xp: entry._sum.amount || 0,
        badgeCount: badgeCountMap.get(student.id) ?? 0,
      });
    });

    return {
      totalStudents,
      totalLevels,
      totalLessons,
      totalAllocations,
      totalChurches,
      totalUsers,
      totalBadges: totalBadgesEarned,
      activeStudents,
      publishedAssessments,
      totalAssessments,
      attendanceRate,
      attendancePrevRate,
      attendanceTarget,
      attendanceTrend,
      studentsAtRisk,
      completedSessions,
      gradeDistribution,
      studentsPerLevel,
      studentsByStatus: studentsByStatus.map(s => ({ status: s.status, count: s._count.id })),
      studentsWithoutGrade,
      assessmentsByStatus,
      assessmentStats: { gradedCount, passCount, passRate, avgGradeScore, recent: { windowDays: 90, gradedCount: recentGraded, passRate: passRateRecent } },
      recentGrades: recentGrades.map(g => ({
        id: g.id,
        studentName: `${g.submission.student.firstName} ${g.submission.student.lastName}`,
        studentPhotoUrl: g.submission.student.photoUrl,
        assessmentTitle: g.submission.assessment.title,
        assessmentId: g.submission.assessment.id,
        score: Number(g.score),
        maxScore: Number(g.maxScore),
        passed: Number(g.score) >= Number(g.submission.assessment.passingScore),
        gradedAt: g.createdAt,
      })),
      recentActivity,
      upcomingSessions,
      topStudents,
      school,
    };
  }

  private async resolveAcademicYear(schoolId: string) {
    return this.prisma.academicYear.findFirst({
      where: { schoolId, isCurrent: true, deletedAt: null },
      orderBy: { startDate: 'desc' },
    });
  }

  async getMine(user: any, schoolId: string, viewRole?: string) {
    const resolvedId = await this.schoolResolver.resolve(schoolId);
    const roles: string[] = Array.isArray(user?.roles) ? user.roles : [];
    if (viewRole && !roles.includes(viewRole)) throw new ForbiddenException('Invalid viewRole');
    const roleToUse = viewRole || roles[0] || 'guest';
    const MINISTRY = ['servant', 'group_leader', 'level_leader'];
    const category = MINISTRY.includes(roleToUse)
      ? 'ministry'
      : roleToUse === 'parent'
        ? 'parent'
        : 'management';

    const school = await this.prisma.school.findUnique({
      where: { id: resolvedId },
      select: { name: true, nameAr: true, logoUrl: true, church: { select: { name: true, logoUrl: true } } },
    });

    if (category === 'parent') return this.getParentView(user, resolvedId, roleToUse, school);
    if (category === 'ministry') return this.getMinistryView(user, resolvedId, roleToUse, school);

    const stats = await this.getStats(schoolId);
    return { category: 'management', role: roleToUse, ...stats };
  }

  private async getMinistryView(user: any, schoolId: string, roleToUse: string, school: any) {
    // Read metadata assignments for this servant
    // req.user from validateUser already carries metadata; only other callers need the lookup.
    const validated = getValidatedUser(user);
    const userRecord = validated
      ? { metadata: validated.metadata }
      : await this.prisma.user.findUnique({
          where: { id: user.id },
          select: { metadata: true },
        });
    const meta = (userRecord?.metadata as any) || {};
    const assignedGroupId = meta.groupId as string | undefined;
    const assignedLevelId = meta.levelId as string | undefined;
    const assignedGradeId = meta.gradeId as string | undefined;

    // If the servant has a metadata group assignment, use ONLY that group
    // Otherwise fall back to attendance session groups
    let groupIds: string[];
    let scoped: boolean;

    if (assignedGroupId) {
      // Metadata assignment takes precedence — only show this group
      groupIds = [assignedGroupId];
      scoped = true;
    } else {
      // Fall back to attendance session groups
      const own = await this.prisma.attendanceSession.findMany({
        where: { schoolId, servantId: user.id },
        select: { groupId: true },
      });
      const ownGroupIds = [...new Set(own.map((s: any) => s.groupId).filter(Boolean))] as string[];
      scoped = ownGroupIds.length > 0;
      groupIds = scoped
        ? ownGroupIds
        : (await this.prisma.group.findMany({
            where: { schoolId, deletedAt: null },
            select: { id: true },
          })).map((g: any) => g.id);
    }

    // Build filter conditions based on assignments
    // (deleted sessions are never live data — every reader must exclude them)
    const sessionWhere: any = { schoolId, groupId: { in: groupIds }, type: 'class', status: 'scheduled', deletedAt: null };
    // Active students only — inactive/graduated records must not inflate
    // "My Students" or dilute attendance denominators.
    const studentWhere: any = { schoolId, groupId: { in: groupIds }, deletedAt: null, status: 'active' };
    const gradeWhereBase: any = { submission: { assessment: { schoolId }, student: { groupId: { in: groupIds } } } };

    // If levelId is assigned, further restrict sessions to that level
    if (assignedLevelId) {
      sessionWhere.levelId = assignedLevelId;
      // Also filter students and grades by level
      studentWhere.levelId = assignedLevelId;
      gradeWhereBase.submission.student.levelId = assignedLevelId;
    }

    // If gradeId is assigned, further restrict students and grades to that school grade
    if (assignedGradeId) {
      studentWhere.gradeId = assignedGradeId;
      gradeWhereBase.submission.student.gradeId = assignedGradeId;
    }

    // If teachingGender is set, only count students of that gender
    const teachingGender = meta.teachingGender as string | undefined;
    if (teachingGender && teachingGender !== 'both') {
      studentWhere.gender = teachingGender;
    }

    const now = new Date();
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date(now);
    todayEnd.setHours(23, 59, 59, 999);
    // "Sessions to Run" = upcoming scheduled sessions only.
    sessionWhere.scheduledDate = { gte: todayStart };
    const daysSinceSat = (now.getDay() + 1) % 7;
    const saturday = new Date(now);
    saturday.setDate(now.getDate() - daysSinceSat);
    saturday.setHours(0, 0, 0, 0);
    // "This Week" follows the Active Days configured on the current academic
    // year (admin-driven). Defaults to Sat+Sun when unset.
    const year = await this.prisma.academicYear.findFirst({
      where: { schoolId, isCurrent: true, deletedAt: null },
      select: { activeDays: true },
    });
    const activeDays: number[] =
      Array.isArray(year?.activeDays) && (year?.activeDays as number[]).length
        ? (year?.activeDays as number[])
        : [6, 0];

    const [sessions, groups, studentsCount, completedSessions, totalSessions, attendanceRate, recentGrades, weekRecords] = await Promise.all([
      this.prisma.attendanceSession.findMany({
        where: sessionWhere,
        orderBy: { scheduledDate: 'asc' },
        take: 8,
        include: {
          level: { select: { id: true, name: true, number: true } },
          group: { select: { id: true, name: true } },
        },
      }),
      this.prisma.group.findMany({
        where: { id: { in: groupIds }, deletedAt: null },
        select: {
          id: true,
          name: true,
          nameAr: true,
          _count: {
            select: {
              students: {
                where: {
                  deletedAt: null,
                  status: 'active',
                  ...(assignedGradeId && { gradeId: assignedGradeId }),
                  ...(teachingGender && teachingGender !== 'both' && { gender: teachingGender }),
                },
              },
            },
          },
        },
      }),
      this.prisma.student.count({ where: studentWhere }),
      this.prisma.attendanceSession.count({ where: { schoolId, groupId: { in: groupIds }, type: 'class', status: 'completed', deletedAt: null } }),
      this.prisma.attendanceSession.count({ where: { schoolId, groupId: { in: groupIds }, type: 'class', deletedAt: null } }),
      // Unmarked and excused rows are neutral (see attendance-metrics).
      this.attendanceRateWhere({
        attendanceSession: { schoolId, groupId: { in: groupIds }, type: 'class', deletedAt: null },
        student: { deletedAt: null },
      }),
      this.prisma.grade.findMany({
        where: {
          ...gradeWhereBase,
          questionId: null,
        },
        orderBy: { createdAt: 'desc' },
        take: 8,
        include: {
          submission: {
            select: {
              assessment: { select: { id: true, title: true, passingScore: true } },
              student: { select: { id: true, firstName: true, lastName: true, photoUrl: true } },
            },
          },
        },
      }),
      this.prisma.attendanceRecord.findMany({
        where: {
          attendanceSession: {
            schoolId,
            groupId: { in: groupIds },
            type: 'class',
            deletedAt: null,
            scheduledDate: { gte: saturday, lte: todayEnd },
          },
          student: { deletedAt: null },
        },
        select: { status: true, attendanceSession: { select: { scheduledDate: true } } },
      }),
    ]);

    // Resolve assigned names for the response
    let assignedGroupName: string | null = null;
    let assignedLevelName: string | null = null;
    let assignedGradeName: string | null = null;
    if (assignedGroupId) {
      const g = await this.prisma.group.findUnique({ where: { id: assignedGroupId }, select: { name: true } });
      assignedGroupName = g?.name || null;
    }
    if (assignedLevelId) {
      const l = await this.prisma.level.findUnique({ where: { id: assignedLevelId }, select: { name: true } });
      assignedLevelName = l?.name || null;
    }
    if (assignedGradeId) {
      const gr = await this.prisma.schoolGrade.findUnique({ where: { id: assignedGradeId }, select: { name: true } });
      assignedGradeName = gr?.name || null;
    }

    const weekInScope = weekRecords.filter((r: any) => {
      const d = new Date(r.attendanceSession?.scheduledDate);
      return !isNaN(d.getTime()) && activeDays.includes(d.getDay());
    });
    // Unmarked rows are pending work, not absence.
    const DECIDED_STATUSES = ['present', 'late', 'absent', 'excused'];
    const weekDecided = weekInScope.filter((r: any) => DECIDED_STATUSES.includes(r.status));
    const weekPresent = weekDecided.filter((r: any) => r.status === 'present').length;
    const weekLate = weekDecided.filter((r: any) => r.status === 'late').length;
    const weekAbsent = weekDecided.filter((r: any) => r.status === 'absent').length;
    const weekExcused = weekDecided.filter((r: any) => r.status === 'excused').length;
    const weekTotal = weekDecided.length;
    const thisWeek = {
      present: weekPresent,
      late: weekLate,
      absent: weekAbsent,
      excused: weekExcused,
      total: weekTotal,
      attendanceRate: rateFromCounts({ present: weekPresent, late: weekLate, absent: weekAbsent }),
    };

    return {
      category: 'ministry',
      role: roleToUse,
      scoped,
      school,
      assigned: {
        groupId: assignedGroupId || null,
        groupName: assignedGroupName,
        levelId: assignedLevelId || null,
        levelName: assignedLevelName,
        gradeId: assignedGradeId || null,
        gradeName: assignedGradeName,
      },
      sessions: (await this.attachSessionSubjectItems(sessions)).map((s: any) => ({
        id: s.id,
        scheduledDate: s.scheduledDate,
        status: s.status,
        levelName: s.level?.name,
        levelNumber: s.level?.number,
        groupName: s.group?.name,
        groupId: s.groupId,
        levelId: s.levelId,
        subjectItemId: s.subjectItemId || null,
        subjectItem: s.subjectItem || null,
      })),
      groups: groups.map((g: any) => ({
        id: g.id,
        name: g.name,
        studentCount: g._count?.students ?? 0,
      })),
      studentsCount,
      attendanceRate,
      completedSessions,
      totalSessions,
      recentGrades: recentGrades.map((g: any) => ({
        id: g.id,
        studentName: `${g.submission.student.firstName} ${g.submission.student.lastName}`,
        studentPhotoUrl: g.submission.student.photoUrl,
        assessmentTitle: g.submission.assessment.title,
        assessmentId: g.submission.assessment.id,
        score: Number(g.score),
        maxScore: Number(g.maxScore),
        passed: Number(g.score) >= Number(g.submission.assessment.passingScore),
        gradedAt: g.createdAt,
      })),
      thisWeek,
    };
  }

  /**
   * Attendance rate over every record matching `where`, counted in the
   * database (one row per status) instead of streaming each record to Node.
   * Same result as calcAttendanceRate over the matching rows: excused and
   * unmarked are neutral.
   */
  private async attendanceRateWhere(where: Prisma.AttendanceRecordWhereInput): Promise<number> {
    const rows = await this.prisma.attendanceRecord.groupBy({ by: ['status'], where, _count: { _all: true } });
    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.status] = r._count._all;
    return rateFromCounts({ present: counts.present ?? 0, late: counts.late ?? 0, absent: counts.absent ?? 0 });
  }

  /**
   * Attach the curriculum subject item to each session, mirroring the
   * attendance module's resolver: prefer the session's own subjectItemId,
   * else the curriculum allocation in the session week's window.
   */
  private async attachSessionSubjectItems(sessions: any[]) {
    if (!sessions.length) return sessions;
    const byId = new Map<string, any>();
    const loadItems = async (ids: string[]) => {
      if (!ids.length) return;
      const items = await this.prisma.subjectItem.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, nameAr: true },
      });
      items.forEach((i: any) => byId.set(i.id, i));
    };
    await loadItems([...new Set(sessions.map((s: any) => s.subjectItemId).filter(Boolean))]);

    const missing = sessions.filter((s: any) => !s.subjectItemId || !byId.has(s.subjectItemId));
    if (missing.length) {
      const levelIds = [...new Set(missing.map((s: any) => s.levelId).filter(Boolean))];
      const times = missing.map((s: any) => new Date(s.scheduledDate).getTime()).filter((n: number) => !isNaN(n));
      if (levelIds.length && times.length) {
        const min = new Date(Math.min(...times));
        min.setHours(0, 0, 0, 0);
        const max = new Date(Math.max(...times) + 7 * 86400000);
        const allocs = await this.prisma.curriculumAllocation.findMany({
          where: { levelId: { in: levelIds }, scheduledDate: { gte: min, lt: max } },
          orderBy: { scheduledDate: 'asc' },
          include: { lesson: { select: { subjectItemId: true } } },
        });
        await loadItems(
          [...new Set(allocs.map((a: any) => a.lesson?.subjectItemId).filter(Boolean))].filter((id: string) => !byId.has(id)),
        );
        for (const s of missing) {
          const sched = new Date(s.scheduledDate);
          if (isNaN(sched.getTime())) continue;
          const weekEnd = new Date(sched.getTime() + 7 * 86400000);
          const alloc = allocs.find(
            (a: any) =>
              a.levelId === s.levelId &&
              new Date(a.scheduledDate) >= sched &&
              new Date(a.scheduledDate) < weekEnd &&
              a.lesson?.subjectItemId,
          );
          if (alloc) s.subjectItemId = alloc.lesson.subjectItemId;
        }
      }
    }
    return sessions.map((s: any) => ({
      ...s,
      subjectItem: s.subjectItemId ? byId.get(s.subjectItemId) || null : null,
    }));
  }

  private async getParentView(user: any, schoolId: string, roleToUse: string, school: any) {
    const parent = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { email: true },
    });
    const [links, emailStudents] = await Promise.all([
      this.prisma.studentParent.findMany({
        where: { parentId: user.id },
        include: {
          student: {
            include: {
              level: { select: { id: true, name: true, number: true } },
              group: { select: { id: true, name: true } },
              grade: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.prisma.student.findMany({
        where: { parentEmail: parent?.email, schoolId, deletedAt: null },
        include: {
          level: { select: { id: true, name: true, number: true } },
          group: { select: { id: true, name: true } },
          grade: { select: { id: true, name: true } },
        },
      }),
    ]);
    const byStudent = new Map<string, any>();
    for (const l of links) byStudent.set(l.student.id, l.student);
    for (const s of emailStudents) {
      if (!byStudent.has(s.id)) byStudent.set(s.id, s);
    }
    const children = Array.from(byStudent.values());
    const isDemo = false;

    // Same for every child: fetch once, before the per-child fan-out.
    const [academicYear, pointConfig] = await Promise.all([
      this.resolveAcademicYear(schoolId),
      this.prisma.systemConfig.findUnique({
        where: { schoolId_key: { schoolId, key: 'point_rules' } },
        select: { value: true },
      }),
    ]);
    const rules: any = (pointConfig?.value as any) || {};
    const presentPoints = rules.presentPoints ?? 5;
    const latePoints = rules.latePoints ?? 2;
    const excusedPoints = rules.excusedPoints ?? 1;
    const liturgyPoints = rules.liturgyPoints ?? 3;
    const behaviorMult = rules.behaviorMultiplier ?? 2;
    const participationMult = rules.participationMultiplier ?? 2;

    const now = new Date();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const twoWeeksAgo = new Date(weekAgo.getTime() - 7 * 24 * 60 * 60 * 1000);

    const childrenData = await Promise.all(
      children.map(async (student: any) => {
        // Compute progress from real activity (attendance, grades, XP transactions).
        // Do NOT read StudentProgress — that is an admin-managed summary, not live data.
        // Every query depends only on the student, so they all run in one wave.
        const [att, grades, xp, recentGrades, badges, recentBadges, upcomingSessions, xpThisW, xpLastW, allocs] = await Promise.all([
          this.prisma.attendanceRecord.findMany({
            where: { studentId: student.id },
            select: { status: true, behavior: true, participation: true, attendedLiturgy: true, createdAt: true },
          }),
          this.prisma.grade.findMany({
            where: { submission: { studentId: student.id }, questionId: null },
            select: { score: true, maxScore: true },
          }),
          this.prisma.xPTransaction.aggregate({ where: { studentId: student.id }, _sum: { amount: true } }),
          this.prisma.grade.findMany({
            where: { submission: { studentId: student.id }, questionId: null },
            orderBy: { createdAt: 'desc' },
            take: 5,
            include: {
              submission: { select: { assessment: { select: { id: true, title: true, passingScore: true } } } },
            },
          }),
          this.prisma.studentBadge.count({ where: { studentId: student.id } }),
          this.prisma.studentBadge.findMany({
            where: { studentId: student.id },
            orderBy: { awardedAt: 'desc' },
            take: 3,
            include: { badge: { select: { id: true, name: true, nameAr: true, iconUrl: true, category: true } } },
          }),
          (student.levelId
            ? this.prisma.attendanceSession.findMany({
                where: {
                  levelId: student.levelId,
                  schoolId,
                  scheduledDate: { gt: new Date() },
                  status: { not: 'cancelled' },
                  deletedAt: null,
                },
                orderBy: { scheduledDate: 'asc' },
                take: 3,
                include: {
                  servant: { select: { id: true, firstName: true, lastName: true } },
                  level: { select: { id: true, name: true } },
                },
              })
            : Promise.resolve([])
          ),
          this.prisma.xPTransaction.aggregate({ where: { studentId: student.id, createdAt: { gte: weekAgo } }, _sum: { amount: true } }),
          this.prisma.xPTransaction.aggregate({ where: { studentId: student.id, createdAt: { gte: twoWeeksAgo, lt: weekAgo } }, _sum: { amount: true } }),
          (academicYear && student.levelId
            ? this.prisma.curriculumAllocation.findMany({
                where: { levelId: student.levelId, academicYearId: academicYear.id },
                orderBy: [{ weekNumber: 'asc' }, { orderIndex: 'asc' }],
                include: { lesson: { select: { id: true, title: true, titleAr: true } } },
              })
            : Promise.resolve(null)
          ),
        ]);
        const attendancePercent = calcAttendanceRate(att);
        const graded = grades.filter((g: any) => Number(g.maxScore) > 0);
        const averageScore = graded.length > 0
          ? Math.round((graded.reduce((s: number, g: any) => s + Number(g.score) / Number(g.maxScore), 0) / graded.length) * 100)
          : 0;
        const totalXp = xp._sum.amount || 0;

        const totalPoints = att.reduce((sum: number, r: any) => {
          let s = 0;
          if (r.status === 'present') s += presentPoints;
          else if (r.status === 'late') s += latePoints;
          else if (r.status === 'excused') s += excusedPoints;
          if (r.behavior) s += r.behavior * behaviorMult;
          if (r.participation) s += r.participation * participationMult;
          if (r.attendedLiturgy) s += liturgyPoints;
          return sum + s;
        }, 0);

        const prog: any = {
          attendancePercent,
          averageScore,
          totalXp,
          currentStreak: 0,
          longestStreak: 0,
          progressPercent: attendancePercent || averageScore || 0,
          completedLessons: 0,
          totalLessons: 0,
        };
        // Weekly attendance windows come from `att` (same studentId filter, split by createdAt).
        const attThisWeek = att.filter((r: any) => r.createdAt >= weekAgo);
        const attLastWeek = att.filter((r: any) => r.createdAt >= twoWeeksAgo && r.createdAt < weekAgo);
        const weeklyComparison = {
          attendanceThisWeek: calcAttendanceRate(attThisWeek),
          attendanceLastWeek: calcAttendanceRate(attLastWeek),
          xpThisWeek: xpThisW._sum.amount || 0,
          xpLastWeek: xpLastW._sum.amount || 0,
        };
        let currentLesson: any = null;
        if (allocs) {
          const completedIdx = prog.completedLessons || 0;
          currentLesson = allocs.length > completedIdx && allocs[completedIdx]
            ? { id: allocs[completedIdx].lesson.id, title: allocs[completedIdx].lesson.title, titleAr: allocs[completedIdx].lesson.titleAr }
            : allocs.length > 0
            ? { id: allocs[allocs.length - 1].lesson.id, title: allocs[allocs.length - 1].lesson.title, titleAr: allocs[allocs.length - 1].lesson.titleAr }
            : null;
        }
        return {
          id: student.id,
          firstName: student.firstName,
          lastName: student.lastName,
          photoUrl: student.photoUrl,
          levelName: student.level?.name,
          levelNumber: student.level?.number,
          groupName: student.group?.name,
          gradeName: student.grade?.name || null,
          totalPoints,
          progress: {
            attendancePercent: Number(prog.attendancePercent),
            averageScore: Number(prog.averageScore),
            totalXp: prog.totalXp,
            currentStreak: prog.currentStreak,
            longestStreak: prog.longestStreak,
            progressPercent: Number(prog.progressPercent),
            completedLessons: prog.completedLessons,
            totalLessons: prog.totalLessons,
          },
          badges,
          recentBadges: recentBadges.map((sb: any) => ({
            id: sb.id,
            badgeId: sb.badge.id,
            name: sb.badge.name,
            nameAr: sb.badge.nameAr,
            iconUrl: sb.badge.iconUrl,
            category: sb.badge.category,
            awardedAt: sb.awardedAt,
          })),
          weeklyComparison,
          upcomingSessions: upcomingSessions.map((sess: any) => ({
            id: sess.id,
            title: sess.servant?.firstName && sess.servant?.lastName ? `${sess.servant.firstName} ${sess.servant.lastName}` : '',
            scheduledDate: sess.scheduledDate,
            levelName: sess.level?.name,
          })),
          currentLesson,
          recentGrades: recentGrades.map((g: any) => ({
            id: g.id,
            assessmentTitle: g.submission.assessment.title,
            assessmentId: g.submission.assessment.id,
            score: Number(g.score),
            maxScore: Number(g.maxScore),
            passed: Number(g.score) >= Number(g.submission.assessment.passingScore),
            gradedAt: g.createdAt,
          })),
        };
      }),
    );

    return { category: 'parent', role: roleToUse, isDemo, school, children: childrenData };
  }

  async getParentLeaderboard(schoolId: string, limit = 10) {
    const resolvedId = await this.schoolResolver.resolve(schoolId);
    const rows = await this.prisma.xPTransaction.groupBy({
      by: ['studentId'],
      where: { student: { schoolId: resolvedId, deletedAt: null } },
      _sum: { amount: true },
      orderBy: { _sum: { amount: 'desc' } },
      take: limit,
    });
    const studentIds = rows.map((r: any) => r.studentId);
    if (studentIds.length === 0) return { leaderboard: [] };
    const students = await this.prisma.student.findMany({
      where: { id: { in: studentIds }, deletedAt: null },
      select: {
        id: true, firstName: true, lastName: true, photoUrl: true,
        grade: { select: { name: true } },
        level: { select: { name: true } },
      },
    });
    const studentMap = new Map(students.map((s: any) => [s.id, s]));
    const leaderboard = rows.map((r: any, i: number) => {
      const s = studentMap.get(r.studentId);
      return {
        rank: i + 1,
        studentId: r.studentId,
        firstName: s?.firstName || 'Unknown',
        lastName: s?.lastName || '',
        photoUrl: s?.photoUrl || null,
        gradeName: s?.grade?.name || null,
        levelName: s?.level?.name || null,
        totalXp: r._sum.amount || 0,
      };
    });
    return { leaderboard };
  }

  // ── Servant Digest ────────────────────────────────────────────────────────

  private async resolveServantClass(userId: string, schoolId: string) {
    // Metadata assignment (servant module) takes precedence over session-derived class
    const userRecord = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { metadata: true },
    });
    const meta = (userRecord?.metadata as any) || {};
    const assignedGroupId = meta.groupId as string | undefined;
    const assignedLevelId = meta.levelId as string | undefined;

    const servantTeachingGender = meta.teachingGender as string | undefined;
    const genderFilter = servantTeachingGender && servantTeachingGender !== 'both' ? { gender: servantTeachingGender } : {};

    if (assignedGroupId) {
      const groupIds = [assignedGroupId];
      const levelIds = assignedLevelId ? [assignedLevelId] : [];
      const studentIds = (await this.prisma.student.findMany({
        where: { groupId: { in: groupIds }, deletedAt: null, ...genderFilter },
        select: { id: true },
      })).map((s: any) => s.id);
      return { groupIds, levelIds, studentIds };
    } else if (assignedLevelId) {
      const levelIds = [assignedLevelId];
      const students = await this.prisma.student.findMany({
        where: { levelId: assignedLevelId, deletedAt: null, ...genderFilter },
        select: { id: true, groupId: true },
      });
      const groupIds = [...new Set(students.map((s: any) => s.groupId).filter(Boolean))] as string[];
      const studentIds = students.map((s: any) => s.id);
      return { groupIds, levelIds, studentIds };
    }

    const ownSessions = await this.prisma.attendanceSession.findMany({
      where: { schoolId, servantId: userId },
      select: { groupId: true, levelId: true },
    });
    const groupIds = [...new Set(ownSessions.map((s: any) => s.groupId).filter(Boolean))] as string[];
    const levelIds = [...new Set(ownSessions.map((s: any) => s.levelId).filter(Boolean))] as string[];
    const studentIds = groupIds.length > 0
      ? (await this.prisma.student.findMany({
          where: { groupId: { in: groupIds }, deletedAt: null, ...genderFilter },
          select: { id: true },
        })).map((s: any) => s.id)
      : [];
    return { groupIds, levelIds, studentIds };
  }

  async getServantDigest(user: any, schoolIdentifier: string) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);

    const { groupIds, levelIds, studentIds } = await this.resolveServantClass(user.id, schoolId);

    // ── ONE STUDENT STORY ────────────────────────────────────────────────
    // Find a student with a recent positive milestone in the last 7 days
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    let studentStory: any = null;

    // Best story: a student with the longest consecutive attendance streak
    if (studentIds.length > 0) {
      // Count streaks per student
      const allRecords = await this.prisma.attendanceRecord.findMany({
        where: { studentId: { in: studentIds } },
        orderBy: { createdAt: 'desc' },
        select: { studentId: true, status: true, createdAt: true },
      });
      // Group in one pass; each list keeps the newest-first query order.
      const recordsByStudent = new Map<string, { status: string }[]>();
      for (const r of allRecords) {
        let list = recordsByStudent.get(r.studentId);
        if (!list) {
          list = [];
          recordsByStudent.set(r.studentId, list);
        }
        list.push(r);
      }
      const streakMap: Record<string, number> = {};
      // Iterate studentIds (not the map) so key order, and the sort tie-breaks below, stay the same.
      for (const id of studentIds) {
        let streak = 0;
        for (const r of recordsByStudent.get(id) ?? []) {
          if (r.status === 'present' || r.status === 'late') streak++;
          else break;
        }
        streakMap[id] = streak;
      }
      // Find student with best streak
      const bestStudentId = Object.entries(streakMap)
        .sort(([, a], [, b]) => b - a)
        .find(([, streak]) => streak >= 2)?.[0];

      if (bestStudentId) {
        const student = await this.prisma.student.findUnique({
          where: { id: bestStudentId },
          select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
        });
        if (student) {
          studentStory = {
            studentId: bestStudentId,
            firstName: student.firstName,
            lastName: student.lastName,
            firstNameAr: student.firstNameAr,
            lastNameAr: student.lastNameAr,
            streak: streakMap[bestStudentId],
            storyEn: `${student.firstName} has attended ${streakMap[bestStudentId]} sessions in a row — their longest streak this term.`,
            storyAr: `${student.firstNameAr || student.firstName} حضر ${streakMap[bestStudentId]} جلسات متتالية — أطول تتابع له هذا الفصل.`,
          };
        }
      }

      // Fallback: first student who earned a badge this week
      if (!studentStory) {
        const recentBadge = await this.prisma.studentBadge.findFirst({
          where: { studentId: { in: studentIds }, awardedAt: { gte: weekAgo } },
          include: {
            student: { select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true } },
            badge: { select: { name: true, nameAr: true } },
          },
          orderBy: { awardedAt: 'desc' },
        });
        if (recentBadge) {
          studentStory = {
            studentId: recentBadge.studentId,
            firstName: recentBadge.student.firstName,
            lastName: recentBadge.student.lastName,
            storyEn: `${recentBadge.student.firstName} earned the "${recentBadge.badge.name}" badge this week.`,
            storyAr: `${recentBadge.student.firstNameAr || recentBadge.student.firstName} حصل على شارة "${recentBadge.badge.nameAr || recentBadge.badge.name}" هذا الأسبوع.`,
          };
        }
      }
    }

    // ── ONE CLASS TREND ──────────────────────────────────────────────────
    let classTrend: any = null;
    if (groupIds.length > 0) {
      const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
      const [thisWeekSessions, lastWeekSessions] = await Promise.all([
        this.prisma.attendanceSession.findMany({
          where: { groupId: { in: groupIds }, type: 'class', scheduledDate: { gte: weekAgo }, deletedAt: null },
          include: { attendanceRecords: { select: { status: true } } },
        }),
        this.prisma.attendanceSession.findMany({
          where: { groupId: { in: groupIds }, type: 'class', scheduledDate: { gte: twoWeeksAgo, lt: weekAgo }, deletedAt: null },
          include: { attendanceRecords: { select: { status: true } } },
        }),
      ]);
      const rate = (sessions: any[]) => {
        const all = sessions.flatMap((s: any) => s.attendanceRecords);
        return calcAttendanceRate(all);
      };
      const thisRate = rate(thisWeekSessions);
      const lastRate = rate(lastWeekSessions);
      const diff = thisRate - lastRate;
      const groups = await this.prisma.group.findMany({ where: { id: { in: groupIds } }, select: { name: true } });
      const groupName = groups[0]?.name || 'your group';
      classTrend = {
        thisWeekRate: thisRate,
        lastWeekRate: lastRate,
        improvement: diff,
        trendEn: diff > 0
          ? `${groupName}'s attendance improved from ${lastRate}% to ${thisRate}% this week — up ${diff}%.`
          : diff < 0
          ? `${groupName}'s attendance dropped from ${lastRate}% to ${thisRate}% this week.`
          : `${groupName}'s attendance held steady at ${thisRate}% this week.`,
        trendAr: diff > 0
          ? `تحسّن حضور ${groupName} من ${lastRate}٪ إلى ${thisRate}٪ هذا الأسبوع — ارتفع ${diff}٪.`
          : diff < 0
          ? `انخفض حضور ${groupName} من ${lastRate}٪ إلى ${thisRate}٪ هذا الأسبوع.`
          : `ثبت حضور ${groupName} على ${thisRate}٪ هذا الأسبوع.`,
      };
    }

    // ── ONE MILESTONE ────────────────────────────────────────────────────
    const totalSessionsTaught = await this.prisma.attendanceSession.count({
      where: { schoolId, servantId: user.id, deletedAt: null },
    });
    const MILESTONES = [10, 25, 50, 100, 200, 500];
    const nextMilestone = MILESTONES.find(m => m > totalSessionsTaught) || null;
    const lastMilestone = [...MILESTONES].reverse().find(m => m <= totalSessionsTaught) || null;
    let milestone: any = null;
    if (lastMilestone !== null && totalSessionsTaught >= lastMilestone && totalSessionsTaught - lastMilestone < 3) {
      milestone = {
        value: lastMilestone,
        totalSessions: totalSessionsTaught,
        messageEn: `You just reached ${lastMilestone} sessions taught. That is ${lastMilestone} hours poured into the next generation.`,
        messageAr: `لقد وصلت للتو إلى ${lastMilestone} جلسة تعليم. هذه ${lastMilestone} ساعة مستثمرة في الجيل القادم.`,
        isFresh: true,
      };
    } else {
      milestone = {
        totalSessions: totalSessionsTaught,
        nextMilestone,
        messageEn: nextMilestone
          ? `You have taught ${totalSessionsTaught} sessions. ${nextMilestone - totalSessionsTaught} more to reach your next milestone.`
          : `You have taught ${totalSessionsTaught} sessions. An extraordinary contribution to the Church.`,
        messageAr: nextMilestone
          ? `علّمت ${totalSessionsTaught} جلسة. ${nextMilestone - totalSessionsTaught} جلسات أخرى للوصول إلى الإنجاز التالي.`
          : `علّمت ${totalSessionsTaught} جلسة. مساهمة استثنائية في الكنيسة.`,
        isFresh: false,
      };
    }

    // ── ABSENCE ALERTS ───────────────────────────────────────────────────
    const absenceAlerts: any[] = [];
    if (studentIds.length > 0) {
      // Same definition as the Priest Pulse and the students-list filter, and one query for the school
      // instead of a query per student.
      const atRisk = await findAtRiskStudents(this.prisma, schoolId);
      const hitIds = studentIds.filter((id: string) => atRisk.has(id));
      if (hitIds.length > 0) {
        const hits = await this.prisma.student.findMany({
          where: { id: { in: hitIds } },
          select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
        });
        for (const student of hits) {
          const streak = atRisk.get(student.id)!;
          absenceAlerts.push({
            studentId: student.id,
            firstName: student.firstName,
            lastName: student.lastName,
            firstNameAr: student.firstNameAr,
            lastNameAr: student.lastNameAr,
            consecutiveAbsences: streak,
            messageEn: `${student.firstName} has missed the last ${streak} sessions. A gentle check-in may help.`,
            messageAr: `${student.firstNameAr || student.firstName} تغيّب عن آخر ${streak} جلسات. قد يساعد التواصل الودي.`,
          });
        }
      }
    }

    // ── NEXT SESSION ────────────────────────────────────────────────────
    const nextSession = await this.prisma.attendanceSession.findFirst({
      where: {
        schoolId,
        servantId: user.id,
        groupId: { in: groupIds },
        type: 'class',
        status: 'scheduled',
        deletedAt: null,
        scheduledDate: { gte: new Date() },
      },
      orderBy: { scheduledDate: 'asc' },
      include: {
        level: { select: { id: true, name: true, number: true } },
        group: { select: { id: true, name: true } },
      },
    });

    return {
      generatedAt: new Date(),
      servant: { id: user.id, firstName: user.firstName, lastName: user.lastName },
      studentStory,
      classTrend,
      milestone,
      absenceAlerts,
      nextSession: nextSession ? {
        id: nextSession.id,
        scheduledDate: nextSession.scheduledDate,
        levelId: nextSession.levelId,
        levelName: (nextSession as any).level?.name,
        levelNumber: (nextSession as any).level?.number,
        groupId: nextSession.groupId,
        groupName: (nextSession as any).group?.name,
      } : null,
    };
  }

  async getClassOverview(user: any, schoolIdentifier: string): Promise<any> {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);
    const { groupIds, levelIds, studentIds } = await this.resolveServantClass(user.id, schoolId);

    const nextSession = await this.prisma.attendanceSession.findFirst({
      where: { schoolId, servantId: user.id, groupId: { in: groupIds }, type: 'class', status: 'scheduled', deletedAt: null, scheduledDate: { gte: new Date() } },
      orderBy: { scheduledDate: 'asc' },
      include: {
        level: { select: { id: true, name: true, number: true } },
        group: { select: { id: true, name: true } },
      },
    });

    let todayLesson: any = null;
    if (levelIds.length > 0) {
      const alloc = await this.prisma.curriculumAllocation.findFirst({
        where: {
          academicYear: { schoolId },
          levelId: { in: levelIds },
          scheduledDate: {
            gte: new Date(new Date().setHours(0, 0, 0, 0)),
            lt: new Date(new Date().setHours(23, 59, 59, 999)),
          },
        },
        orderBy: { scheduledDate: 'asc' },
        include: {
          lesson: { select: { id: true, title: true, titleAr: true, titleCoptic: true } },
          level: { select: { id: true, name: true, number: true } },
          subject: { select: { name: true } },
        },
      });
      if (alloc) {
        todayLesson = {
          lessonId: alloc.lessonId,
          title: alloc.lesson.title,
          titleAr: alloc.lesson.titleAr,
          titleCoptic: alloc.lesson.titleCoptic,
          levelId: alloc.levelId,
          levelName: alloc.level.name,
          levelNumber: alloc.level.number,
          subjectName: alloc.subject.name,
          scheduledDate: alloc.scheduledDate,
        };
      }
    }

    const nextWeekday = nextSession ? new Date(nextSession.scheduledDate).getDay() : null;
    const roster = await this.buildClassRoster(studentIds, todayLesson ? todayLesson.lessonId : null, nextWeekday, user.id);

    return {
      servant: { id: user.id, firstName: user.firstName, lastName: user.lastName },
      nextSession: nextSession ? {
        id: nextSession.id,
        scheduledDate: nextSession.scheduledDate,
        levelId: nextSession.levelId,
        levelName: nextSession.level?.name,
        levelNumber: nextSession.level?.number,
        groupId: nextSession.groupId,
        groupName: nextSession.group?.name,
      } : null,
      todayLesson,
      roster,
    };
  }

  /**
   * Birthdays in the servant's class from a week ago to a week ahead, with everything the
   * servant needs to greet them: who to message (the student's own number, else the
   * parent's), the sign-off, and the facts behind the personal message variant.
   */
  /**
   * Which students' birthdays this user may see: their own class by default, or the whole school
   * when they ask for scope 'school' and hold a school-wide role. Returns a student `where`, or null
   * when they have no class.
   */
  private async birthdayStudentFilter(user: any, schoolId: string, scope: 'class' | 'school'): Promise<Record<string, any> | null> {
    const roles: string[] = Array.isArray(user?.roles) ? user.roles : [];
    if (scope === 'school' && roles.some((r) => BIRTHDAY_SCHOOL_ROLES.includes(r))) {
      return { schoolId, deletedAt: null };
    }
    const { studentIds } = await this.resolveServantClass(user.id, schoolId);
    return studentIds.length === 0 ? null : { id: { in: studentIds }, deletedAt: null };
  }

  /**
   * Birthdays from a week ago to a week ahead, with everything needed to greet them: who to message
   * (the student's own number, else the parent's), the sign-off, and the facts behind the personal
   * message. Servants get their class; admins can ask for the whole school.
   */
  async getBirthdays(user: any, schoolIdentifier: string, scope: 'class' | 'school' = 'class') {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);
    const studentFilter = await this.birthdayStudentFilter(user, schoolId, scope);

    const [school, servant] = await Promise.all([
      this.prisma.school.findUnique({
        where: { id: schoolId },
        select: { name: true, timezone: true, church: { select: { name: true } } },
      }),
      this.prisma.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true } }),
    ]);
    const today = localToday(new Date(), school?.timezone || 'UTC');
    const signoff = {
      servantName: servant ? `${servant.firstName} ${servant.lastName}`.trim() : '',
      school: school?.name ?? '',
      church: school?.church?.name ?? '',
    };
    if (!studentFilter) return { today: today.toISOString().slice(0, 10), signoff, birthdays: [] };

    const students = await this.prisma.student.findMany({
      where: studentFilter,
      select: {
        id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true,
        photoUrl: true, dateOfBirth: true, metadata: true,
        levelId: true, groupId: true,
        level: { select: { name: true, number: true } },
        group: { select: { name: true } },
      },
    });

    const due = students
      .map((st: any) => ({ st, bday: studentBirthdayWindow(new Date(st.dateOfBirth), today) }))
      .filter((x): x is { st: any; bday: NonNullable<typeof x.bday> } =>
        !!x.bday && x.bday.daysAway >= -BIRTHDAY_WINDOW_DAYS && x.bday.daysAway <= BIRTHDAY_WINDOW_DAYS);
    if (due.length === 0) return { today: today.toISOString().slice(0, 10), signoff, birthdays: [] };

    const greetings = await this.prisma.studentBirthdayGreeting.findMany({
      where: { studentId: { in: due.map(({ st }) => st.id) } },
      select: {
        studentId: true, year: true, note: true, greetedAt: true,
        servant: { select: { firstName: true, lastName: true } },
      },
    });

    const birthdays = await Promise.all(due.map(async ({ st, bday }) => {
      const previousBirthday = new Date(Date.UTC(
        bday.date.getUTCFullYear() - 1, bday.date.getUTCMonth(), bday.date.getUTCDate(),
      ));
      const [lastThree, sessionsAttended, hymnsLearned] = await Promise.all([
        this.prisma.attendanceRecord.findMany({
          where: { studentId: st.id }, orderBy: { recordedAt: 'desc' }, take: 3, select: { status: true },
        }),
        this.prisma.attendanceRecord.count({
          where: { studentId: st.id, status: { in: ['present', 'late'] }, recordedAt: { gte: previousBirthday } },
        }),
        this.prisma.lessonProgress.count({
          where: { studentId: st.id, masteryStatus: { in: ['known', 'mastered'] }, updatedAt: { gte: previousBirthday } },
        }),
      ]);

      const meta = (st.metadata as any) || {};
      const studentPhone: string | undefined = meta.studentPhone || undefined;
      const parentPhone: string | undefined = meta.parentPhone || meta.parentWhatsApp || meta.phone || undefined;
      const greeting = greetings.find((g: any) => g.studentId === st.id && g.year === bday.year);

      return {
        studentId: st.id,
        firstName: st.firstName,
        lastName: st.lastName,
        firstNameAr: st.firstNameAr,
        lastNameAr: st.lastNameAr,
        photoUrl: st.photoUrl,
        levelId: st.levelId ?? null,
        levelName: st.level?.name ?? null,
        levelNumber: st.level?.number ?? null,
        groupId: st.groupId ?? null,
        groupName: st.group?.name ?? null,
        birthdayDate: bday.date.toISOString().slice(0, 10),
        daysAway: bday.daysAway,
        turningAge: bday.turningAge,
        recipientPhone: studentPhone || parentPhone || null,
        recipientKind: studentPhone ? 'student' : parentPhone ? 'parent' : null,
        missedThreeWeeks: lastThree.length >= 3 && lastThree.every((r: any) => r.status === 'absent'),
        sessionsAttended,
        hymnsLearned,
        greeted: greeting
          ? {
              note: greeting.note ?? null,
              at: greeting.greetedAt,
              by: greeting.servant ? `${greeting.servant.firstName} ${greeting.servant.lastName}`.trim() : null,
            }
          : null,
      };
    }));

    // Nearest first; on a tie the upcoming birthday outranks the one that already passed.
    birthdays.sort((a, b) => Math.abs(a.daysAway) - Math.abs(b.daysAway) || b.daysAway - a.daysAway);
    return { today: today.toISOString().slice(0, 10), signoff, birthdays };
  }

  /** Mark a student's current birthday as greeted (or undo it), with an optional private note. */
  async setBirthdayGreeted(
    user: any, schoolIdentifier: string, studentId: string,
    dto: { done?: boolean; note?: string }, scope: 'class' | 'school' = 'class',
  ) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);
    const studentFilter = await this.birthdayStudentFilter(user, schoolId, scope);
    const allowed = studentFilter
      ? await this.prisma.student.findFirst({ where: { ...studentFilter, id: studentId }, select: { id: true } })
      : null;
    if (!allowed) throw new NotFoundException('Student not found in your class');

    const [student, school] = await Promise.all([
      this.prisma.student.findUnique({ where: { id: studentId }, select: { dateOfBirth: true } }),
      this.prisma.school.findUnique({ where: { id: schoolId }, select: { timezone: true } }),
    ]);
    if (!student) throw new NotFoundException('Student not found');
    const bday = studentBirthdayWindow(new Date(student.dateOfBirth), localToday(new Date(), school?.timezone || 'UTC'));
    if (!bday || Math.abs(bday.daysAway) > BIRTHDAY_WINDOW_DAYS) throw new BadRequestException('This student has no birthday this week');

    const where = { studentId_year: { studentId, year: bday.year } };
    if (dto.done === false) {
      await this.prisma.studentBirthdayGreeting.deleteMany({ where: { studentId, year: bday.year } });
      return { greeted: null };
    }
    const note = dto.note === undefined ? undefined : dto.note.trim() || null;
    const saved = await this.prisma.studentBirthdayGreeting.upsert({
      where,
      create: { schoolId, studentId, servantId: user.id, year: bday.year, note: note ?? null },
      update: { servantId: user.id, ...(note !== undefined ? { note } : {}) },
    });
    const sender = await this.prisma.user.findUnique({ where: { id: user.id }, select: { firstName: true, lastName: true } });
    const by = sender ? `${sender.firstName} ${sender.lastName}`.trim() : null;
    return { greeted: { note: saved.note ?? null, at: saved.greetedAt, by } };
  }

  /** A 'done' follow-up only counts for a week; after that the student is open again if still flagged. */
  private toFollowUpView(f: any, doneSince: number) {
    if (!f) return null;
    const isDone = f.status === 'done' && !!f.completedAt && new Date(f.completedAt).getTime() >= doneSince;
    return { done: isDone, note: f.note ?? null, completedAt: isDone ? f.completedAt : null };
  }

  /** Tick (or untick) a student on the servant's follow-up checklist, optionally with a note. */
  async setFollowUp(user: any, schoolIdentifier: string, studentId: string, dto: { done?: boolean; note?: string }) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);
    const { studentIds } = await this.resolveServantClass(user.id, schoolId);
    if (!studentIds.includes(studentId)) throw new NotFoundException('Student not found in your class');

    const note = dto.note === undefined ? undefined : dto.note.trim() || null;
    const data: any = {};
    if (dto.done !== undefined) {
      data.status = dto.done ? 'done' : 'open';
      data.completedAt = dto.done ? new Date() : null;
    }
    if (note !== undefined) data.note = note;

    const saved = await this.prisma.servantFollowUp.upsert({
      where: { servantId_studentId: { servantId: user.id, studentId } },
      create: { schoolId, servantId: user.id, studentId, status: 'open', ...data },
      update: data,
    });
    return this.toFollowUpView(saved, Date.now() - FOLLOW_UP_DONE_WINDOW_MS);
  }

  private async buildClassRoster(
    studentIds: string[],
    followUpLessonId: string | null,
    nextSessionWeekday: number | null,
    servantId: string,
  ): Promise<any[]> {
    const roster: any[] = [];
    if (studentIds.length === 0) return roster;

    const followUps = await this.prisma.servantFollowUp.findMany({
      where: { servantId, studentId: { in: studentIds } },
      select: { studentId: true, status: true, note: true, completedAt: true },
    });
    const followUpByStudent = Object.fromEntries(followUps.map((f: any) => [f.studentId, f]));
    const doneSince = Date.now() - FOLLOW_UP_DONE_WINDOW_MS;

    const students = await this.prisma.student.findMany({
      where: { id: { in: studentIds }, deletedAt: null },
      select: {
        id: true, firstName: true, lastName: true,
        firstNameAr: true, lastNameAr: true, photoUrl: true,
      },
    });

    const records = await this.prisma.attendanceRecord.findMany({
      where: { studentId: { in: studentIds } },
      orderBy: { recordedAt: 'desc' },
      select: {
        studentId: true, status: true, recordedAt: true,
        note: true, noteCategory: true, isPrivateNote: true,
      },
    });

    let progressByStudent: Record<string, any> = {};
    if (followUpLessonId) {
      const progresses = await this.prisma.lessonProgress.findMany({
        where: { lessonId: followUpLessonId, studentId: { in: studentIds } },
        select: { studentId: true, masteryStatus: true },
      });
      progressByStudent = Object.fromEntries(progresses.map(p => [p.studentId, p]));
    }

    const overdueIds = new Set(
      (await this.prisma.lessonProgress.findMany({
        where: { studentId: { in: studentIds }, nextReviewAt: { lt: new Date() } },
        select: { studentId: true },
      })).map(p => p.studentId),
    );

    const ungradedIds = new Set(
      (await this.prisma.assessmentSubmission.findMany({
        where: { studentId: { in: studentIds }, grades: { none: {} } },
        select: { studentId: true },
      })).map(s => s.studentId),
    );

    for (const student of students) {
      const sr = records.filter(r => r.studentId === student.id);
      const attendanceRate = calcAttendanceRate(sr);
      const lastStatus = sr[0]?.status ?? null;

      const lastTwo = sr.slice(0, 2);
      const lastTwoAbsent = lastTwo.length >= 2 && lastTwo.every(r => r.status === 'absent');
      const historicallyAbsentOnWeekday = nextSessionWeekday !== null
        && sr.filter(r => r.status === 'absent' && new Date(r.recordedAt).getDay() === nextSessionWeekday).length >= 2;
      const likelyAbsent = attendanceRate < 60 || lastTwoAbsent || historicallyAbsentOnWeekday;

      const reasons: string[] = [];
      if (overdueIds.has(student.id)) reasons.push('overdue_review');
      if (followUpLessonId) {
        const p = progressByStudent[student.id];
        if (p && (p.masteryStatus === 'not_started' || p.masteryStatus === 'introduced')) reasons.push('low_mastery');
      }
      if (sr.length >= 3 && sr.slice(0, 3).every(r => r.status === 'absent')) reasons.push('absent_3plus');
      if (ungradedIds.has(student.id)) reasons.push('ungraded_assessment');

      const notes = sr
        .filter(r => r.note)
        .slice(0, 5)
        .map(r => ({ category: r.noteCategory, note: r.note, isPrivate: r.isPrivateNote, createdAt: r.recordedAt }));

      roster.push({
        studentId: student.id,
        firstName: student.firstName,
        lastName: student.lastName,
        firstNameAr: student.firstNameAr,
        lastNameAr: student.lastNameAr,
        photoUrl: student.photoUrl,
        attendanceRate,
        lastAttendanceStatus: lastStatus,
        likelyAbsent,
        needsFollowUp: reasons.length > 0,
        followUpReasons: reasons,
        notes,
        followUp: this.toFollowUpView(followUpByStudent[student.id], doneSince),
      });
    }

    roster.sort((a, b) => {
      const aFlag = a.likelyAbsent || a.needsFollowUp ? 0 : 1;
      const bFlag = b.likelyAbsent || b.needsFollowUp ? 0 : 1;
      if (aFlag !== bFlag) return aFlag - bFlag;
      return (a.lastName || '').localeCompare(b.lastName || '');
    });

    return roster;
  }

  private mapAllocToLesson(alloc: any) {
    return {
      lessonId: alloc.lessonId,
      title: alloc.lesson.title,
      titleAr: alloc.lesson.titleAr,
      titleCoptic: alloc.lesson.titleCoptic,
      levelId: alloc.levelId,
      levelName: alloc.level.name,
      levelNumber: alloc.level.number,
      subjectName: alloc.subject.name,
      subjectColor: alloc.subject.color,
      audioUrl: alloc.lesson.audioUrl,
      subjectItemId: alloc.lesson.subjectItemId,
      hazzat: alloc.lesson.subjectItem?.hazzat ?? null,
      presentationUrl: alloc.lesson.subjectItem?.presentationUrl ?? null,
      recordingUrl: alloc.lesson.subjectItem?.recordingUrl ?? null,
      scheduledDate: alloc.scheduledDate,
    };
  }

  private async findNextUpcomingLesson(levelIds: string[], schoolId: string, nextSessionDate: Date | null) {
    const lessons = await this.findUpcomingLessons(levelIds, schoolId, nextSessionDate);
    return lessons[0] || null;
  }

  /**
   * All allocated lessons for the coming class (plural): the anchor week
   * (session week, else the next active class day's week), else every
   * allocation sharing the nearest future date, else every allocation
   * sharing the most recent past date. A day can carry several subjects,
   * so callers must render the whole list, not just the first row.
   */
  private async findUpcomingLessons(levelIds: string[], schoolId: string, nextSessionDate: Date | null): Promise<any[]> {
    if (levelIds.length === 0) return [];
    // Anchor on the upcoming session's week; without a session (nothing
    // scheduled yet) anchor on the next active class day from the academic
    // calendar (admins allocate around active days, e.g. Saturdays) so the
    // allocated lesson for the coming class surfaces instead of a false
    // "no lesson scheduled" state.
    let anchor: Date;
    if (nextSessionDate) {
      anchor = new Date(nextSessionDate);
    } else {
      const year = await this.prisma.academicYear.findFirst({
        where: { schoolId, isCurrent: true, deletedAt: null },
        select: { activeDays: true },
      });
      const activeDays: number[] =
        Array.isArray(year?.activeDays) && (year?.activeDays as number[]).length
          ? (year?.activeDays as number[])
          : [6, 0];
      anchor = new Date();
      anchor.setHours(0, 0, 0, 0);
      for (let i = 0; i < 7 && !activeDays.includes(anchor.getDay()); i++) {
        anchor.setDate(anchor.getDate() + 1);
      }
    }
    const weekStart = new Date(anchor);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekEnd.getDate() + 7);
    const allocArgs = (dateFilter: any, order: 'asc' | 'desc') => ({
      where: {
        academicYear: { schoolId },
        levelId: { in: levelIds },
        scheduledDate: dateFilter,
      },
      orderBy: { scheduledDate: order },
      include: {
        lesson: {
          select: {
            id: true, title: true, titleAr: true, titleCoptic: true,
            audioUrl: true,
            subjectItemId: true,
            subjectItem: { select: { hazzat: true, presentationUrl: true, recordingUrl: true } },
          },
        },
        level: { select: { id: true, name: true, number: true } },
        subject: { select: { name: true, color: true } },
      },
    });
    const startOfDay = (d: Date) => {
      const c = new Date(d);
      c.setHours(0, 0, 0, 0);
      return c;
    };
    // 1. The anchor week (session week, else the next active class day's week).
    let allocs = (await this.prisma.curriculumAllocation.findMany(
      allocArgs({ gte: weekStart, lt: weekEnd }, 'asc'),
    )) || [];
    if (!allocs.length) {
      // 2. Every allocation sharing the nearest future date — what the
      // servant teaches next.
      const nearest = await this.prisma.curriculumAllocation.findFirst(
        allocArgs({ gte: startOfDay(new Date()) }, 'asc'),
      );
      if (nearest?.scheduledDate) {
        const day = startOfDay(new Date(nearest.scheduledDate));
        const next = new Date(day.getTime() + 86400000);
        allocs =
          (await this.prisma.curriculumAllocation.findMany(
            allocArgs({ gte: day, lt: next }, 'asc'),
          )) || [];
      }
    }
    if (!allocs.length) {
      // 3. Every allocation sharing the most recent past date — last resort
      // so the card never lies empty while a curriculum exists.
      const latest = await this.prisma.curriculumAllocation.findFirst(
        allocArgs({ lt: weekStart }, 'desc'),
      );
      if (latest?.scheduledDate) {
        const day = startOfDay(new Date(latest.scheduledDate));
        const next = new Date(day.getTime() + 86400000);
        allocs =
          (await this.prisma.curriculumAllocation.findMany(
            allocArgs({ gte: day, lt: next }, 'asc'),
          )) || [];
      }
    }
    return allocs.map((a: any) => this.mapAllocToLesson(a));
  }

  async getWeeklyBriefing(user: any, schoolIdentifier: string): Promise<any> {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);
    const { groupIds, levelIds, studentIds } = await this.resolveServantClass(user.id, schoolId);

    const nextSession = await this.prisma.attendanceSession.findFirst({
      where: {
        schoolId,
        servantId: user.id,
        groupId: { in: groupIds },
        type: 'class',
        status: 'scheduled',
        deletedAt: null,
        scheduledDate: { gte: new Date() },
      },
      orderBy: { scheduledDate: 'asc' },
      include: {
        level: { select: { id: true, name: true, number: true } },
        group: { select: { id: true, name: true } },
      },
    });

    const teachingDate = nextSession ? new Date(nextSession.scheduledDate) : new Date();
    const coptic = getCopticContext(teachingDate);
    const upcomingLessons = await this.findUpcomingLessons(levelIds, schoolId, nextSession ? new Date(nextSession.scheduledDate) : null);
    const nextLesson = upcomingLessons[0] || null;
    const nextSessionWeekday = nextSession ? new Date(nextSession.scheduledDate).getDay() : null;
    const roster = await this.buildClassRoster(studentIds, nextLesson ? nextLesson.lessonId : null, nextSessionWeekday, user.id);

    return {
      generatedAt: new Date(),
      coptic,
      nextSession: nextSession ? {
        id: nextSession.id,
        scheduledDate: nextSession.scheduledDate,
        levelId: nextSession.levelId,
        levelName: nextSession.level?.name,
        levelNumber: nextSession.level?.number,
        groupId: nextSession.groupId,
        groupName: nextSession.group?.name,
      } : null,
      nextLesson,
      nextLessons: upcomingLessons,
      roster,
    };
  }

  // ── Absence Cascade ───────────────────────────────────────────────────────

  async runAbsenceCascade(schoolIdentifier: string, notificationsService: any) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);

    const students = await this.prisma.student.findMany({
      where: { schoolId, deletedAt: null },
      select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, parentEmail: true, groupId: true },
    });

    const cascaded: string[] = [];

    for (const student of students) {
      // Get last 3 attendance records ordered by date
      const lastRecords = await this.prisma.attendanceRecord.findMany({
        where: { studentId: student.id },
        orderBy: { createdAt: 'desc' },
        take: 3,
        select: { status: true },
      });

      if (lastRecords.length < 3) continue;
      if (!lastRecords.every((r: any) => r.status === 'absent')) continue;

      // Find parent users
      const parents = await this.prisma.studentParent.findMany({
        where: { studentId: student.id },
        select: { parentId: true },
      });
      const parentByEmail = student.parentEmail
        ? await this.prisma.user.findFirst({ where: { email: student.parentEmail, schoolId }, select: { id: true } })
        : null;

      const parentIds = new Set([
        ...parents.map((p: any) => p.parentId),
        ...(parentByEmail ? [parentByEmail.id] : []),
      ]);

      const name = student.firstName;
      const nameAr = student.firstNameAr || student.firstName;

      // Notify parents
      for (const parentId of parentIds) {
        // Check if already notified this week
        const existing = await this.prisma.notification.findFirst({
          where: {
            schoolId, userId: parentId, type: 'absence_cascade',
            createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
            referenceType: 'student',
            referenceId: student.id,
          },
        });
        if (existing) continue;

        await notificationsService.createNotification({
          schoolId,
          userId: parentId,
          type: 'absence_cascade',
          title: `We miss ${name} in class`,
          titleAr: `نشتاق إلى ${nameAr} في الفصل`,
          body: `${name} hasn\'t been to class for the last 3 sessions. We hope everything is alright and look forward to seeing them soon.`,
          bodyAr: `${nameAr} لم يحضر الفصل في آخر 3 جلسات. نأمل أن يكون كل شيء على ما يرام ونتطلع إلى رؤيته قريباً.`,
        });
      }

      // Find and notify servant
      if (student.groupId) {
        const servantSession = await this.prisma.attendanceSession.findFirst({
          where: { groupId: student.groupId, schoolId, deletedAt: null },
          orderBy: { scheduledDate: 'desc' },
          select: { servantId: true },
        });
        if (servantSession?.servantId) {
          const existingServant = await this.prisma.notification.findFirst({
            where: {
              schoolId, userId: servantSession.servantId, type: 'absence_cascade_servant',
              createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
              referenceType: 'student',
              referenceId: student.id,
            },
          });
          if (!existingServant) {
            // Create servant notification (we'll add direct student reference support later)
            await this.prisma.notification.create({
              data: {
                schoolId,
                userId: servantSession.servantId,
                type: 'absence_cascade_servant',
                title: `${name} hasn\'t attended in 3 sessions`,
                titleAr: `${nameAr} لم يحضر منذ 3 جلسات`,
                body: `${name} has missed the last 3 sessions. No action required — just in case you want to check in.`,
                bodyAr: `${nameAr} تغيّب عن آخر 3 جلسات. لا حاجة لأي إجراء — فقط للعلم، في حال أردت التواصل.`,
                channel: 'in_app',
                referenceType: 'student',
                referenceId: student.id,
                sentAt: new Date(),
                deliveredAt: new Date(),
              },
            });
          }
        }
      }

      cascaded.push(student.id);
    }

    return { processed: students.length, cascaded: cascaded.length, studentIds: cascaded };
  }

  // ── Practice Stats ───────────────────────────────────────────────────────

  async getPracticeStats(user: any, schoolIdentifier: string) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);

    const ownSessions = await this.prisma.attendanceSession.findMany({
      where: { schoolId, servantId: user.id },
      select: { groupId: true },
    });
    const groupIds = [...new Set(ownSessions.map((s: any) => s.groupId).filter(Boolean))] as string[];

    const students = await this.prisma.student.findMany({
      where: { groupId: { in: groupIds }, deletedAt: null },
      select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
      orderBy: { firstName: 'asc' },
    });

    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const practices = await this.prisma.familyPractice.groupBy({
      by: ['studentId'],
      where: { studentId: { in: students.map((s: any) => s.id) }, practicedAt: { gte: weekAgo } },
      _count: { id: true },
    });

    const practiceMap = new Map<string, number>();
    for (const p of practices) {
      practiceMap.set(p.studentId, p._count.id);
    }

    return {
      weekStart: weekAgo,
      students: students.map((s: any) => ({
        id: s.id,
        firstName: s.firstName,
        lastName: s.lastName,
        firstNameAr: s.firstNameAr,
        lastNameAr: s.lastNameAr,
        practiceCount: practiceMap.get(s.id) || 0,
      })),
    };
  }

  async getLevelReport(user: any, schoolIdentifier: string) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);
    const userMeta = (user.metadata as any) || {};
    const levelId = userMeta.levelId as string | undefined;

    if (!levelId) {
      return { error: 'No level assigned to this user' };
    }

    const level = await this.prisma.level.findUnique({
      where: { id: levelId },
      select: { name: true, nameAr: true },
    });

    // Get all students in this level
    const students = await this.prisma.student.findMany({
      where: { levelId, deletedAt: null },
      select: { id: true, groupId: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    });

    // Get unique group IDs from students
    const groupIds = [...new Set(students.map(s => s.groupId))];
    const groups = await this.prisma.group.findMany({
      where: { id: { in: groupIds }, deletedAt: null },
      select: { id: true, name: true },
    });

    // Count servants
    const servantCount = await this.prisma.user.count({
      where: {
        schoolId,
        metadata: { path: ['levelId'], equals: levelId },
        deletedAt: null,
      },
    });

    // Attendance rate
    const attendanceRate = await this.attendanceRateWhere({
      attendanceSession: { schoolId, groupId: { in: groupIds }, deletedAt: null },
    });

    // Assessment completion
    const studentIds = students.map(s => s.id);
    const submissionCount = await this.prisma.assessmentSubmission.count({
      where: { studentId: { in: studentIds } },
    });
    const assessmentCompletionRate = students.length > 0
      ? Math.round((submissionCount / (students.length * 5)) * 100) // Assume 5 assessments per student
      : 0;

    // Mastery distribution (from grades)
    const grades = await this.prisma.grade.findMany({
      where: { submission: { studentId: { in: studentIds } }, questionId: null },
      select: { score: true, maxScore: true },
    });

    const masteryRates = grades.map(g => {
      const maxScore = typeof g.maxScore === 'object' ? g.maxScore.toNumber() : Number(g.maxScore);
      const score = typeof g.score === 'object' ? g.score.toNumber() : Number(g.score);
      return maxScore > 0 ? (score / maxScore) * 100 : 0;
    });
    const masteryDistribution = {
      excellent: masteryRates.filter(r => r >= 90).length,
      good: masteryRates.filter(r => r >= 80 && r < 90).length,
      satisfactory: masteryRates.filter(r => r >= 70 && r < 80).length,
      needsImprovement: masteryRates.filter(r => r < 70).length,
    };

    // Normalize to percentages
    const total = Object.values(masteryDistribution).reduce((a, b) => a + b, 0) || 1;
    const masteryPct = {
      excellent: total > 0 ? Math.round((masteryDistribution.excellent / total) * 100) : 0,
      good: total > 0 ? Math.round((masteryDistribution.good / total) * 100) : 0,
      satisfactory: total > 0 ? Math.round((masteryDistribution.satisfactory / total) * 100) : 0,
      needsImprovement: total > 0 ? Math.round((masteryDistribution.needsImprovement / total) * 100) : 0,
    };

    // Top and low performers
    const studentScores = students.map(s => {
      const studentGrades = grades.filter(g => {
        const maxScore = typeof g.maxScore === 'object' ? g.maxScore.toNumber() : Number(g.maxScore);
        return maxScore > 0;
      });
      const avgScore = studentGrades.length > 0
        ? Math.round(studentGrades.reduce((sum, g) => {
          const score = typeof g.score === 'object' ? g.score.toNumber() : Number(g.score);
          const maxScore = typeof g.maxScore === 'object' ? g.maxScore.toNumber() : Number(g.maxScore);
          return sum + (score / maxScore);
        }, 0) / studentGrades.length * 100)
        : 0;
      return {
        name: `${s.firstName} ${s.lastName}`,
        score: avgScore,
      };
    });

    const topPerformers = studentScores.length > 0 ? studentScores.sort((a, b) => b.score - a.score).slice(0, 10) : [];
    const lowPerformers = studentScores.length > 0 ? studentScores.sort((a, b) => a.score - b.score).slice(0, 10) : [];

    return {
      levelName: level?.name || 'Level',
      levelNameAr: level?.nameAr || 'مستوى',
      totalStudents: students.length,
      totalServants: servantCount,
      totalGroups: groupIds.length,
      attendanceRate,
      assessmentCompletionRate,
      masteryDistribution: masteryPct || { excellent: 0, good: 0, satisfactory: 0, needsImprovement: 0 },
      topPerformers,
      lowPerformers,
      recentActivity: [],
    };
  }

  async getGroupReport(user: any, schoolIdentifier: string) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);
    const userMeta = (user.metadata as any) || {};
    const groupId = userMeta.groupId as string | undefined;

    if (!groupId) {
      return { error: 'No group assigned to this user' };
    }

    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      select: { name: true, nameAr: true },
    });

    const students = await this.prisma.student.findMany({
      where: { groupId, deletedAt: null },
      select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
    });

    const studentIds = students.map(s => s.id);

    const attendanceRate = await this.attendanceRateWhere({
      attendanceSession: { schoolId, groupId, deletedAt: null },
    });

    const submissionCount = await this.prisma.assessmentSubmission.count({
      where: { studentId: { in: studentIds } },
    });
    const assessmentCompletionRate = students.length > 0
      ? Math.round((submissionCount / (students.length * 5)) * 100)
      : 0;

    const grades = await this.prisma.grade.findMany({
      where: { submission: { studentId: { in: studentIds } }, questionId: null },
      select: { score: true, maxScore: true },
    });

    const masteryRates = grades.map(g => {
      const maxScore = typeof g.maxScore === 'object' ? g.maxScore.toNumber() : Number(g.maxScore);
      const score = typeof g.score === 'object' ? g.score.toNumber() : Number(g.score);
      return maxScore > 0 ? (score / maxScore) * 100 : 0;
    });
    const masteryDistribution = {
      excellent: masteryRates.filter(r => r >= 90).length,
      good: masteryRates.filter(r => r >= 80 && r < 90).length,
      satisfactory: masteryRates.filter(r => r >= 70 && r < 80).length,
      needsImprovement: masteryRates.filter(r => r < 70).length,
    };

    const total = Object.values(masteryDistribution).reduce((a, b) => a + b, 0) || 1;
    const masteryPct = {
      excellent: total > 0 ? Math.round((masteryDistribution.excellent / total) * 100) : 0,
      good: total > 0 ? Math.round((masteryDistribution.good / total) * 100) : 0,
      satisfactory: total > 0 ? Math.round((masteryDistribution.satisfactory / total) * 100) : 0,
      needsImprovement: total > 0 ? Math.round((masteryDistribution.needsImprovement / total) * 100) : 0,
    };

    const studentScores = students.map(s => {
      const studentGrades = grades.filter(g => {
        const maxScore = typeof g.maxScore === 'object' ? g.maxScore.toNumber() : Number(g.maxScore);
        return maxScore > 0;
      });
      const avgScore = studentGrades.length > 0
        ? Math.round(studentGrades.reduce((sum, g) => {
          const score = typeof g.score === 'object' ? g.score.toNumber() : Number(g.score);
          const maxScore = typeof g.maxScore === 'object' ? g.maxScore.toNumber() : Number(g.maxScore);
          return sum + (score / maxScore);
        }, 0) / studentGrades.length * 100)
        : 0;
      return {
        name: `${s.firstName} ${s.lastName}`,
        score: avgScore,
      };
    });

    const topPerformers = studentScores.length > 0 ? studentScores.sort((a, b) => b.score - a.score).slice(0, 10) : [];
    const lowPerformers = studentScores.length > 0 ? studentScores.sort((a, b) => a.score - b.score).slice(0, 10) : [];

    return {
      groupName: group?.name || 'Group',
      groupNameAr: group?.nameAr || 'مجموعة',
      totalStudents: students.length,
      attendanceRate,
      assessmentCompletionRate,
      masteryDistribution: masteryPct || { excellent: 0, good: 0, satisfactory: 0, needsImprovement: 0 },
      topPerformers,
      lowPerformers,
      recentActivity: [],
    };
  }
}