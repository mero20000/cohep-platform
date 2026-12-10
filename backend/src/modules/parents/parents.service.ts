import { Injectable, Logger, NotFoundException, ForbiddenException, HttpException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { HymnLearningService } from '../curriculum/hymn-learning.service';
import { rateFromCounts } from '../attendance/attendance-metrics';
import { liveByKey, scoreOf } from '../assessments/assessment-lifecycle';
import { AuditService } from '../audit/audit.service';
import { ChildLinkThrottleService } from './child-link-throttle.service';

/** One answer for every way a link attempt can fail, so it reveals nothing about which part was wrong. */
const NO_MATCH_MESSAGE = 'No matching student found. Check the student code and date of birth.';

/**
 * Passed in place of a parent's user id when the student themselves is the caller.
 *
 * Deliberately not a valid uuid, so it can never collide with a real User.id and can only
 * originate from server-side code in this repository — it is never accepted from a
 * request body, a query parameter or a route parameter.
 */
export const STUDENT_SELF = '__student_self__';

@Injectable()
export class ParentsService {
  private readonly logger = new Logger(ParentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly hymnLearning: HymnLearningService,
    private readonly audit: AuditService,
    private readonly linkThrottle: ChildLinkThrottleService,
  ) {}

  async unlinkChild(studentId: string, userId: string) {
    const parent = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    if (!parent) throw new NotFoundException('Parent not found');

    // Delete explicit StudentParent join record if it exists
    await this.prisma.studentParent.deleteMany({
      where: { studentId, parentId: userId },
    });

    // Also clear parentEmail on the student if it matches the parent's email
    if (parent.email) {
      await this.prisma.student.updateMany({
        where: { id: studentId, parentEmail: parent.email },
        data: { parentEmail: null },
      });
    }

    return this.getChildren(userId);
  }

  async getChildren(userId: string) {
    const parent = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, schoolId: true },
    });
    if (!parent) return [];

    const [links, emailStudents] = await Promise.all([
      this.prisma.studentParent.findMany({
        where: { parentId: userId },
        include: {
          student: {
            include: {
              level: { select: { number: true, name: true } },
              group: { select: { name: true } },
              grade: { select: { name: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.student.findMany({
        where: { parentEmail: parent.email, schoolId: parent.schoolId, deletedAt: null },
        include: {
          level: { select: { number: true, name: true } },
          group: { select: { name: true } },
          grade: { select: { name: true } },
        },
      }),
    ]);

    const byStudent = new Map<string, any>();
    for (const sp of links) {
      byStudent.set(sp.student.id, sp);
    }
    for (const s of emailStudents) {
      if (!byStudent.has(s.id)) {
        byStudent.set(s.id, { student: s, relationship: 'parent', isPrimary: false });
      }
    }

    return Promise.all(Array.from(byStudent.values()).map(sp => this.mapStudentParent(sp)));
  }

  private async mapStudentParent(sp: any) {
    const attCounts = await this.getAttendanceCounts(sp.student.id);
    const upcomingCount = await this.prisma.attendanceSession.count({
      where: {
        groupId: sp.student.groupId,
        status: 'scheduled',
        scheduledDate: { gte: new Date() },
      },
    });
    // Compute total points from attendance records
    const [attRecords, pointConfig, badgeCount, currentLesson] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: { studentId: sp.student.id, attendanceSession: { OR: [{ notes: null }, { notes: { not: 'liturgy' } }] } },
        select: { status: true, behavior: true, participation: true, attendedLiturgy: true },
      }),
      this.prisma.systemConfig.findUnique({
        where: { schoolId_key: { schoolId: sp.student.schoolId, key: 'point_rules' } },
        select: { value: true },
      }),
      this.prisma.studentBadge.count({ where: { studentId: sp.student.id } }),
      this.getChildrenCurrentLesson(sp.student.id),
    ]);
    const rules: any = (pointConfig?.value as any) || {};
    const presentPoints = rules.presentPoints ?? 5;
    const latePoints = rules.latePoints ?? 2;
    const excusedPoints = rules.excusedPoints ?? 1;
    const liturgyPoints = rules.liturgyPoints ?? 3;
    const behaviorMult = rules.behaviorMultiplier ?? 2;
    const participationMult = rules.participationMultiplier ?? 2;
    const totalPoints = attRecords.reduce((sum: number, r: any) => {
      let s = 0;
      if (r.status === 'present') s += presentPoints;
      else if (r.status === 'late') s += latePoints;
      else if (r.status === 'excused') s += excusedPoints;
      if (r.behavior) s += r.behavior * behaviorMult;
      if (r.participation) s += r.participation * participationMult;
      if (r.attendedLiturgy) s += liturgyPoints;
      return sum + s;
    }, 0);
    return {
      relationship: sp.relationship,
      isPrimary: sp.isPrimary,
      student: {
        id: sp.student.id,
        studentCode: sp.student.studentCode,
        firstName: sp.student.firstName,
        lastName: sp.student.lastName,
        firstNameAr: sp.student.firstNameAr,
        lastNameAr: sp.student.lastNameAr,
        photoUrl: sp.student.photoUrl,
        levelNumber: sp.student.level?.number,
        levelName: sp.student.level?.name,
        groupName: sp.student.group?.name,
        gradeName: sp.student.grade?.name || null,
        status: sp.student.status,
        totalPoints,
        badges: badgeCount,
        ...attCounts,
        upcomingSessions: upcomingCount,
        attendanceRate: rateFromCounts(attCounts),
      },
      currentLesson,
    };
  }

  private async getChildrenCurrentLesson(studentId: string) {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { schoolId: true, levelId: true },
    });
    if (!student?.levelId) return null;

    const academicYear = await this.prisma.academicYear.findFirst({
      where: { schoolId: student.schoolId, isCurrent: true },
    });
    if (!academicYear) return null;

    const now = new Date();
    const yearStart = new Date(academicYear.startDate);
    const yearEnd = new Date(academicYear.endDate);
    const totalDays = (yearEnd.getTime() - yearStart.getTime()) / (1000 * 60 * 60 * 24);
    const elapsed = (now.getTime() - yearStart.getTime()) / (1000 * 60 * 60 * 24);
    const term = totalDays > 0 ? Math.min(Math.ceil((elapsed / totalDays) * 3), 3) : 1;

    const allocation = await this.prisma.curriculumAllocation.findFirst({
      where: {
        academicYearId: academicYear.id,
        levelId: student.levelId,
        term,
        scheduledDate: { lte: now },
        status: 'active',
      },
      include: {
        lesson: {
          select: { id: true, title: true, titleAr: true, audioUrl: true, audioDuration: true },
        },
      },
      orderBy: { scheduledDate: 'desc' },
    });
    if (!allocation?.lesson) return null;
    return allocation.lesson;
  }

  async getChild(studentId: string, userId: string) {
    const parent = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    const link = await this.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId, parentId: userId } },
      include: {
        student: {
          include: {
            level: { select: { number: true, name: true } },
            group: { select: { name: true } },
            grade: { select: { name: true } },
          },
        },
      },
    });
    const student =
      link?.student ??
      (await this.prisma.student.findFirst({
        where: { id: studentId, parentEmail: parent?.email, deletedAt: null },
        include: {
          level: { select: { number: true, name: true } },
          group: { select: { name: true } },
          grade: { select: { name: true } },
        },
      }));
    if (!student) throw new ForbiddenException('You are not a parent of this student');
    return (await this.mapStudentParent({ student, relationship: link?.relationship || 'parent', isPrimary: link?.isPrimary || false })).student;
  }

  /**
   * Links a child to a parent account. The student code alone is a sequential, printable number, so
   * the child's date of birth is required too, attempts are limited, and every failure gets the same
   * answer. Linking never writes `student.parentEmail`: that field decides where absence alerts go
   * and is only changed by staff. Existing parents and the school's admins are told about the link.
   */
  async linkChild(studentCode: string, dateOfBirth: string, userId: string, relationship = 'parent') {
    const parent = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { schoolId: true, firstName: true, lastName: true, email: true },
    });
    if (!parent) throw new NotFoundException('Parent not found');

    this.linkThrottle.recordAttempt(userId);
    this.linkThrottle.assertSchoolNotLocked(parent.schoolId);

    const student = await this.prisma.student.findFirst({
      where: { studentCode, schoolId: parent.schoolId, deletedAt: null },
    });
    const dobMatches = !!student && student.dateOfBirth.toISOString().slice(0, 10) === dateOfBirth;
    if (!student || !dobMatches) {
      this.linkThrottle.recordSchoolFailure(parent.schoolId);
      throw new NotFoundException(NO_MATCH_MESSAGE);
    }

    const existing = await this.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId: student.id, parentId: userId } },
    });
    if (!existing) {
      await this.prisma.studentParent.create({
        data: { studentId: student.id, parentId: userId, relationship, isPrimary: false },
      });
      await this.recordNewLink(student, parent, userId, relationship);
    }
    return this.getChildren(userId);
  }

  /** Audit entry plus in-app notices. Best effort: a failure here must not undo or block the link. */
  private async recordNewLink(
    student: { id: string; schoolId: string; firstName: string; lastName: string },
    parent: { firstName: string; lastName: string },
    userId: string,
    relationship: string,
  ) {
    try {
      await this.audit.log({
        schoolId: student.schoolId,
        userId,
        action: 'parent.link_child',
        entityType: 'student',
        entityId: student.id,
        metadata: { relationship },
      });

      const [admins, otherParents] = await Promise.all([
        this.prisma.user.findMany({
          where: {
            schoolId: student.schoolId,
            isActive: true,
            deletedAt: null,
            userRoles: { some: { role: { name: { in: ['admin', 'principal'] } } } },
          },
          select: { id: true },
        }),
        this.prisma.studentParent.findMany({
          where: { studentId: student.id, parentId: { not: userId } },
          select: { parentId: true },
        }),
      ]);
      const recipients = [...new Set([...admins.map((a) => a.id), ...otherParents.map((p) => p.parentId)])].filter(
        (id) => id !== userId,
      );
      if (recipients.length === 0) return;

      const who = `${parent.firstName} ${parent.lastName}`.trim();
      const child = `${student.firstName} ${student.lastName}`.trim();
      await this.prisma.notification.createMany({
        skipDuplicates: true,
        data: recipients.map((id) => ({
          schoolId: student.schoolId,
          userId: id,
          studentId: student.id,
          type: 'parent_linked',
          title: 'New parent linked to a student',
          titleAr: 'تم ربط ولي أمر جديد بطالب',
          body: `${who} linked to ${child} as ${relationship}. If this is unexpected, contact the school.`.slice(0, 500),
          bodyAr: `قام ${who} بالارتباط بالطالب ${child} (${relationship}). إذا لم يكن هذا متوقعاً، يرجى التواصل مع المدرسة.`.slice(0, 500),
          channel: 'in_app',
          referenceType: 'student_parent',
          referenceId: `${student.id}:${userId}:${id}`,
          sentAt: new Date(),
          deliveredAt: new Date(),
        })),
      });
    } catch (err) {
      this.logger.warn(`Could not record parent link for student ${student.id}: ${(err as Error).message}`);
    }
  }

  async getChildAttendance(studentId: string, userId: string) {
    await this.verifyParent(userId, studentId);
    const records = await this.prisma.attendanceRecord.findMany({
      where: { studentId, attendanceSession: { deletedAt: null, OR: [{ notes: null }, { notes: { not: 'liturgy' } }] } },
      include: {
        attendanceSession: {
          include: { level: { select: { number: true, name: true } } },
        },
      },
      orderBy: { recordedAt: 'desc' },
      take: 50,
    });
    return records.map(r => ({
      id: r.id,
      date: r.attendanceSession?.scheduledDate,
      status: r.status,
      homeworkStatus: r.homeworkStatus,
      note: r.note,
      levelNumber: r.attendanceSession?.level?.number,
      levelName: r.attendanceSession?.level?.name,
    }));
  }

  async getChildAssessments(studentId: string, userId: string) {
    await this.verifyParent(userId, studentId);
    const all = await this.prisma.assessmentSubmission.findMany({
      where: { studentId, status: { not: 'superseded' } },
      include: {
        assessment: { include: { subject: { select: { name: true, nameAr: true } } } },
        grades: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    // One entry per assessment from its live record (same rule as the student's own view and the
    // teacher screens), plus the parent's own home-practice reports, which are separate evidence.
    const reports = all.filter(s => s.submissionType === 'parent_report');
    const live = Array.from(liveByKey(all.filter(s => s.submissionType !== 'parent_report'), s => s.assessmentId).values());
    const submissions = [...live, ...reports].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return submissions.map(s => {
      const mark = scoreOf(s.grades);
      const totalScore = mark?.score ?? 0;
      const maxScore = mark?.maxScore || Number(s.assessment.totalPoints);
      const percentage = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;
      return {
        id: s.id,
        assessmentId: s.assessment.id,
        title: s.assessment.title,
        titleAr: s.assessment.titleAr,
        subject: s.assessment.subject?.name,
        subjectAr: s.assessment.subject?.nameAr,
        status: s.status,
        score: totalScore,
        maxScore,
        percentage,
        passed: percentage >= Number(s.assessment.passingScore),
        gradedAt: s.grades.length > 0 ? s.grades[0]?.gradedAt : null,
        referenceRecordingUrl: s.assessment.referenceRecordingUrl ?? null,
        referenceRecordingName: s.assessment.referenceRecordingName ?? null,
      };
    });
  }

  async getChildProgress(studentId: string, userId: string) {
    await this.verifyParent(userId, studentId);
    const sessions = await this.prisma.attendanceSession.findMany({
      where: { groupId: (await this.prisma.student.findUnique({ where: { id: studentId }, select: { groupId: true } }))?.groupId, status: 'completed', deletedAt: null },
      select: { id: true, scheduledDate: true, levelId: true },
      orderBy: { scheduledDate: 'desc' },
      take: 20,
    });
    const assessments = await this.prisma.assessmentSubmission.findMany({
      where: { studentId, status: 'graded' },
      select: { id: true, createdAt: true, grades: { select: { score: true, maxScore: true } } },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    return { sessions, assessments };
  }

  private async getAttendanceCounts(studentId: string) {
    const records = await this.prisma.attendanceRecord.findMany({
      where: { studentId, attendanceSession: { deletedAt: null, OR: [{ notes: null }, { notes: { not: 'liturgy' } }] } },
      select: { status: true },
    });
    let present = 0, late = 0, absent = 0, excused = 0;
    for (const r of records) {
      if (r.status === 'present') present++;
      else if (r.status === 'late') late++;
      else if (r.status === 'absent') absent++;
      else if (r.status === 'excused') excused++;
    }
    return { total: records.length, present, late, absent, excused };
  }


  async getChildHome(studentId: string, userId: string) {
    await this.verifyParent(userId, studentId);

    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      include: {
        level: { select: { id: true, number: true, name: true } },
        group: { select: { id: true, name: true } },
      },
    });
    if (!student) throw new NotFoundException('Student not found');

    const levelId = student.levelId;
    const schoolId = student.schoolId;

    // Best-effort sections (mastery, servant feedback) start immediately and
    // carry their own fallbacks, so a hymn-learning failure never fails the
    // home aggregate.
    type MasteryBySubject = {
      subjectId: string;
      subjectName: string;
      total: number;
      learned: number;
      inProgress: number;
      notStarted: number;
    };
    type Mastery = { stats: unknown; dueReviewCount: number; bySubject: MasteryBySubject[] };
    type RecentFeedback = Array<{ hymnTitle: string; servantRating: number | null; servantNote: string | null; reviewedAt: Date }>;

    // Mastery data — same hymn-learning model the student portal uses, so
    // parents and students see ONE coherent progress story (Phase A de-silo).
    const masteryP: Promise<Mastery> = (async (): Promise<Mastery> => {
      try {
        const [hymnMap, dueReview, learningStats] = await Promise.all([
          this.hymnLearning.getStudentHymnMap(studentId, schoolId),
          this.hymnLearning.getDueForReview(studentId, schoolId),
          this.hymnLearning.getStudentStats(studentId, schoolId),
        ]);
        const items = Array.isArray(hymnMap) ? hymnMap : [];
        const bySubjectMap = new Map<string, MasteryBySubject>();
        for (const item of items) {
          const sid = item?.subject?.id || 'unknown';
          if (!bySubjectMap.has(sid)) {
            bySubjectMap.set(sid, {
              subjectId: String(sid),
              subjectName: item?.subject?.name || 'Unknown',
              total: 0, learned: 0, inProgress: 0, notStarted: 0,
            });
          }
          const bucket = bySubjectMap.get(sid)!;
          bucket.total += 1;
          // masteryStatus lives on the per-student LessonProgress row (may be absent)
          const m = (item as { progress?: { masteryStatus?: string } | null })?.progress?.masteryStatus;
          if (m === 'mastered' || m === 'known') bucket.learned += 1;
          else if (m && m !== 'not_started') bucket.inProgress += 1;
          else bucket.notStarted += 1;
        }
        return {
          stats: learningStats,
          dueReviewCount: Array.isArray(dueReview) ? dueReview.length : 0,
          bySubject: [...bySubjectMap.values()],
        };
      } catch {
        return { stats: null, dueReviewCount: 0, bySubject: [] };
      }
    })();

    // Listening Loop: recent servant reviews of the child's practice
    // recordings, so parents see the same guidance their child received.
    const recentFeedbackP: Promise<RecentFeedback> = (async (): Promise<RecentFeedback> => {
      try {
        const sessions = await this.prisma.hymnPracticeSession.findMany({
          where: { studentId, servantReviewedAt: { not: null } } as any,
          orderBy: { servantReviewedAt: 'desc' } as any,
          take: 5,
          select: {
            servantRating: true,
            servantNote: true,
            servantReviewedAt: true,
            lesson: { select: { title: true, titleAr: true } },
          },
        });
        return sessions.map(s => ({
          hymnTitle: s.lesson?.title || '',
          servantRating: s.servantRating ?? null,
          servantNote: s.servantNote ?? null,
          reviewedAt: s.servantReviewedAt as unknown as Date,
        }));
      } catch {
        // Feedback is best-effort; never block the home aggregate.
        return [];
      }
    })();

    // Attendance: same filter as before (liturgy sessions excluded, sessions
    // with null notes kept), counted in the database instead of in JS.
    const attWhere = {
      studentId,
      attendanceSession: { deletedAt: null, OR: [{ notes: null }, { notes: { not: 'liturgy' } }] },
    };

    // All independent reads run in one wave. The level-gated trio resolves to
    // empty arrays when the student has no level, exactly as before.
    const [
      xpResult,
      recentTx,
      studentBadges,
      present,
      total,
      recentActivity,
      allocations,
      passedSubs,
      manualPasses,
    ] = await Promise.all([
      this.prisma.xPTransaction.aggregate({
        where: { studentId },
        _sum: { amount: true },
      }),
      this.prisma.xPTransaction.findMany({
        where: { studentId },
        orderBy: { createdAt: 'desc' },
        take: 60,
        select: { createdAt: true },
      }),
      this.prisma.studentBadge.findMany({
        where: { studentId },
        include: { badge: { select: { id: true, name: true, description: true, category: true, iconUrl: true, xpReward: true } } },
        orderBy: { awardedAt: 'desc' },
      }),
      this.prisma.attendanceRecord.count({ where: { ...attWhere, status: 'present' } }),
      this.prisma.attendanceRecord.count({ where: attWhere }),
      this.prisma.xPTransaction.findMany({
        where: { studentId },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { amount: true, type: true, description: true, createdAt: true },
      }),
      // Distinct subjects for this level via curriculum allocations
      levelId
        ? this.prisma.curriculumAllocation.findMany({
            where: { levelId },
            include: {
              subject: { select: { id: true, name: true, nameAr: true } },
            },
            orderBy: { orderIndex: 'asc' },
            take: 30,
          })
        : Promise.resolve([]),
      // Assessments this student passed
      levelId
        ? this.prisma.assessmentSubmission.findMany({
            where: { studentId, status: 'submitted' },
            select: {
              assessmentId: true,
              grades: { select: { score: true, maxScore: true } },
            },
          })
        : Promise.resolve([]),
      // Servant-awarded manual passes: subject IDs the student passed outright
      levelId
        ? this.prisma.studentSubjectPass.findMany({
            where: { studentId },
            select: { subjectItem: { select: { subjectId: true } } },
          })
        : Promise.resolve([]),
    ]);

    // XP & streak
    const totalXp = xpResult._sum.amount || 0;
    const xpLevel = Math.floor(totalXp / 100) + 1;
    const xpInCurrentLevel = totalXp % 100;

    let streak = 0;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let cursor = new Date(today);
    const txDays = new Set(recentTx.map(t => { const d = new Date(t.createdAt); d.setHours(0,0,0,0); return d.getTime(); }));
    for (let i = 0; i < 60; i++) {
      if (txDays.has(cursor.getTime())) { streak++; cursor.setDate(cursor.getDate() - 1); }
      else break;
    }

    const attendanceRate = total > 0 ? Math.round((present / total) * 100) : 0;

    // Hymn Journey — built from subjects allocated to this student's level
    const journeyItems: any[] = [];
    if (levelId) {
      const passedAssessmentIds = new Set<string>();
      for (const sub of passedSubs) {
        const ts = sub.grades.reduce((s: number, g: any) => s + Number(g.score), 0);
        const ms = sub.grades.reduce((s: number, g: any) => s + Number(g.maxScore), 0);
        if (ms > 0 && ts / ms >= 0.5) passedAssessmentIds.add(sub.assessmentId);
      }
      const manuallyPassedSubjectIds = new Set(manualPasses.map(x => x.subjectItem.subjectId));

      // One batched lookup of every allocated subject's assessments (this used
      // to be one query per subject inside the loop below).
      const subjectIdSet = new Set<string>();
      for (const alloc of allocations) if (alloc.subject) subjectIdSet.add(alloc.subjectId);
      const subjectIds = [...subjectIdSet];
      const assessmentIdsBySubject = new Map<string, string[]>();
      if (subjectIds.length > 0) {
        const subjectAssessments = await this.prisma.assessment.findMany({
          where: { subjectId: { in: subjectIds } },
          select: { id: true, subjectId: true },
        });
        for (const a of subjectAssessments) {
          const list = assessmentIdsBySubject.get(a.subjectId);
          if (list) list.push(a.id);
          else assessmentIdsBySubject.set(a.subjectId, [a.id]);
        }
      }

      // De-duplicate subjects, keeping allocation orderIndex order
      const seenSubjects = new Set<string>();
      for (const alloc of allocations) {
        if (!alloc.subject || seenSubjects.has(alloc.subject.id)) continue;
        seenSubjects.add(alloc.subject.id);

        // Check if student has a passed assessment for this subject
        const isPassed =
          (assessmentIdsBySubject.get(alloc.subjectId) ?? []).some(id => passedAssessmentIds.has(id)) ||
          manuallyPassedSubjectIds.has(alloc.subjectId);

        journeyItems.push({
          id: alloc.subject.id,
          name: alloc.subject.name || `Subject ${journeyItems.length + 1}`,
          nameAr: alloc.subject.nameAr,
          subject: alloc.subject.name,
          subjectAr: alloc.subject.nameAr,
          status: isPassed ? 'completed' : 'upcoming',
        });
      }
    }
    const firstUpcoming = journeyItems.findIndex(i => i.status === 'upcoming');
    if (firstUpcoming >= 0) journeyItems[firstUpcoming].status = 'current';

    // Seasonal challenge
    const month = new Date().getMonth();
    const seasonalChallenges: Record<number, any> = {
      11: { title: 'Kiahk Challenge', titleAr: 'تحدي كيهك', description: 'Learn 3 Kiahk praise hymns before Christmas', descriptionAr: 'تعلم 3 تراتيل تسبحة كيهك قبل الميلاد', icon: '⭐' },
      2: { title: 'Great Lent Challenge', titleAr: 'تحدي الصوم الكبير', description: 'Practice the fasting hymns every week', descriptionAr: 'تدرب على تراتيل الصوم كل أسبوع', icon: '✝' },
      3: { title: 'Holy Week Challenge', titleAr: 'تحدي أسبوع الآلام', description: 'Learn the Golgotha Praises before Great Friday', descriptionAr: 'تعلم تسبحة الجلجثة قبل الجمعة العظيمة', icon: '🕊' },
      4: { title: 'Resurrection Challenge', titleAr: 'تحدي القيامة', description: 'Sing the Resurrection hymns with joy this season', descriptionAr: 'رتل تراتيل القيامة بفرح في هذا الموسم', icon: '🌟' },
    };
    const challenge = seasonalChallenges[month] || {
      title: 'Weekly Practice Challenge', titleAr: 'تحدي الأسبوع',
      description: 'Practice your current hymn 3 times this week', descriptionAr: 'تدرب على ترنيمتك الحالية 3 مرات هذا الأسبوع',
      icon: '🎵',
    };

    const [mastery, recentFeedback] = await Promise.all([masteryP, recentFeedbackP]);

    return {
      student: {
        id: student.id,
        firstName: student.firstName,
        lastName: student.lastName,
        firstNameAr: student.firstNameAr,
        lastNameAr: student.lastNameAr,
        photoUrl: student.photoUrl,
        studentCode: student.studentCode,
        levelNumber: student.level?.number,
        levelName: student.level?.name,
        groupName: student.group?.name,
      },
      xp: { total: totalXp, level: xpLevel, inCurrentLevel: xpInCurrentLevel, toNextLevel: 100 - xpInCurrentLevel },
      streak,
      badges: studentBadges.map(sb => ({
        id: sb.id, badgeId: sb.badge.id, name: sb.badge.name,
        description: sb.badge.description, category: sb.badge.category,
        icon: sb.badge.iconUrl, xpReward: sb.badge.xpReward, earnedAt: sb.awardedAt,
      })),
      attendance: { present, total, rate: attendanceRate },
      journey: journeyItems,
      challenge,
      recentActivity: recentActivity.map(t => ({ amount: t.amount, type: t.type, description: t.description, date: t.createdAt })),
      mastery,
      recentFeedback,
    };
  }

  async getCurrentLesson(studentId: string, userId: string) {
    await this.verifyParent(userId, studentId);
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { schoolId: true, levelId: true },
    });
    if (!student) throw new NotFoundException('Student not found');

    const academicYear = await this.prisma.academicYear.findFirst({
      where: { schoolId: student.schoolId, isCurrent: true },
    });
    if (!academicYear) return null;

    const now = new Date();
    const yearStart = new Date(academicYear.startDate);
    const yearEnd = new Date(academicYear.endDate);
    const totalDays = (yearEnd.getTime() - yearStart.getTime()) / (1000 * 60 * 60 * 24);
    const elapsed = (now.getTime() - yearStart.getTime()) / (1000 * 60 * 60 * 24);
    const term = totalDays > 0 ? Math.min(Math.ceil((elapsed / totalDays) * 3), 3) : 1;

    const allocation = await this.prisma.curriculumAllocation.findFirst({
      where: {
        academicYearId: academicYear.id,
        levelId: student.levelId,
        term,
        scheduledDate: { lte: now },
        status: { in: ['active', 'published'] },
      },
      include: {
        lesson: {
          include: {
            sessions: { orderBy: { orderIndex: 'asc' } },
            subject: { select: { name: true, nameAr: true } },
            level: { select: { number: true, name: true } },
            subjectItem: {
              select: {
                id: true, name: true, nameAr: true, nameCoptic: true,
                recordingUrl: true, hazzat: true, presentationUrl: true,
                presentationData: true,
              },
            },
          },
        },
        subject: { select: { name: true, nameAr: true } },
      },
      orderBy: { scheduledDate: 'desc' },
    });

    if (!allocation) {
      // Fallback: get subject items directly from SubjectItemLevel for the child's level
      const level = await this.prisma.level.findUnique({
        where: { id: student.levelId },
        select: { number: true, name: true },
      });
      if (!level) return null;

      const subjectItemLevels = await this.prisma.subjectItemLevel.findMany({
        where: { levelNumber: level.number },
        include: {
          subjectItem: {
            select: {
              id: true, name: true, nameAr: true, nameCoptic: true,
              recordingUrl: true, hazzat: true, presentationUrl: true,
              presentationData: true, subjectId: true,
            },
          },
        },
        take: 10,
      });

      const items = subjectItemLevels
        .map(sil => sil.subjectItem)
        .filter(Boolean);

      if (items.length === 0) return null;

      return {
        lesson: null,
        subject: null,
        level: { number: level.number, name: level.name },
        subjectItems: items,
        source: 'subject_item_level',
      };
    }

    return {
      lesson: {
        id: allocation.lesson.id,
        title: allocation.lesson.title,
        titleAr: allocation.lesson.titleAr,
        titleCoptic: allocation.lesson.titleCoptic,
        description: allocation.lesson.description,
        descriptionAr: allocation.lesson.descriptionAr,
        requiredMemorization: allocation.lesson.requiredMemorization,
        requiredMemorizationAr: allocation.lesson.requiredMemorizationAr,
        sessions: allocation.lesson.sessions.map(s => ({
          id: s.id,
          title: s.title,
          titleAr: s.titleAr,
          orderIndex: s.orderIndex,
          contentEn: s.contentEn,
          contentAr: s.contentAr,
          contentCoptic: s.contentCoptic,
        })),
      },
      subject: { name: allocation.subject.name, nameAr: allocation.subject.nameAr },
      level: { number: allocation.lesson.level.number, name: allocation.lesson.level.name },
      subjectItem: (allocation.lesson as any).subjectItem || null,
    };
  }

  async logPractice(studentId: string, lessonId: string, userId: string) {
    await this.verifyParent(userId, studentId);
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { schoolId: true },
    });
    if (!student) throw new NotFoundException('Student not found');

    const [xpRewardCfg, weeklyLimitCfg] = await Promise.all([
      this.prisma.systemConfig.findUnique({
        where: { schoolId_key: { schoolId: student.schoolId, key: 'practice_xp_reward' } },
      }),
      this.prisma.systemConfig.findUnique({
        where: { schoolId_key: { schoolId: student.schoolId, key: 'practice_weekly_limit' } },
      }),
    ]);
    const xpReward = (xpRewardCfg?.value as number) ?? 20;
    const weeklyLimit = (weeklyLimitCfg?.value as number) ?? 3;

    const now = new Date();
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - now.getDay());
    startOfWeek.setHours(0, 0, 0, 0);

    const weeklyCount = await this.prisma.familyPractice.count({
      where: { studentId, practicedAt: { gte: startOfWeek } },
    });

    if (weeklyCount >= weeklyLimit) {
      throw new HttpException(
        { error: 'Weekly limit reached', weeklyCount, weeklyLimit },
        429,
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const practice = await tx.familyPractice.create({
        data: { studentId, lessonId, schoolId: student.schoolId, source: 'parent' },
      });

      const xpAgg = await tx.xPTransaction.aggregate({
        where: { studentId },
        _sum: { amount: true },
      });
      const currentBalance = xpAgg._sum.amount || 0;

      await tx.xPTransaction.create({
        data: {
          studentId,
          amount: xpReward,
          balanceAfter: currentBalance + xpReward,
          type: 'practice',
          referenceType: 'family_practice',
          referenceId: practice.id,
          description: 'Practiced lesson at home',
          createdBy: userId,
        },
      });

      return practice;
    });

    // Phase B de-silo: parent-guided practice feeds the SAME mastery model the
    // student portal uses (SM-2 spaced repetition), not just XP. A parent
    // session is a guided run, so it logs a solid self-rating of 4/5. Never
    // fail the XP flow if mastery logging hiccups.
    try {
      await this.hymnLearning.logPracticeSession({
        studentId,
        lessonId,
        schoolId: student.schoolId,
        selfRating: 4,
      });
    } catch {
      // Mastery logging is best-effort; XP already recorded.
    }

    return { practiced: true, xpAwarded: xpReward, weeklyCount: weeklyCount + 1, weeklyLimit };
  }

  async getPracticeSummary(studentId: string, userId: string) {
    await this.verifyParent(userId, studentId);
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { schoolId: true },
    });
    if (!student) throw new NotFoundException('Student not found');

    const weeklyLimitCfg = await this.prisma.systemConfig.findUnique({
      where: { schoolId_key: { schoolId: student.schoolId, key: 'practice_weekly_limit' } },
    });
    const weeklyLimit = (weeklyLimitCfg?.value as number) ?? 3;

    const now = new Date();
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - now.getDay());
    startOfWeek.setHours(0, 0, 0, 0);

    const [weeklyCount, lastPractice, totalPractices] = await Promise.all([
      this.prisma.familyPractice.count({
        where: { studentId, practicedAt: { gte: startOfWeek } },
      }),
      this.prisma.familyPractice.findFirst({
        where: { studentId },
        orderBy: { practicedAt: 'desc' },
        select: { practicedAt: true },
      }),
      this.prisma.familyPractice.count({ where: { studentId } }),
    ]);

    return { weeklyCount, weeklyLimit, lastPracticedAt: lastPractice?.practicedAt || null, totalPractices };
  }

  async logLiturgy(studentId: string, date: string, notes: string | undefined, userId: string) {
    await this.verifyParent(userId, studentId);
    const liturgyDate = new Date(date);
    liturgyDate.setHours(0, 0, 0, 0);

    // Fetch student to get schoolId
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { schoolId: true },
    });
    if (!student) {
      throw new HttpException({ error: 'Student not found' }, 404);
    }

    const existing = await this.prisma.familyLiturgy.findUnique({
      where: { studentId_date: { studentId, date: liturgyDate } },
    });

    // (studentId, date) is unique. Rejection used to delete the row, which freed the date
    // to be claimed again; now that the row survives, a rejected claim would block that
    // date permanently unless re-filing re-opens it. Losing the ability to correct a
    // mistaken rejection would be a worse bug than the one being fixed.
    if (existing?.status === 'rejected') {
      const reopened = await this.prisma.familyLiturgy.update({
        where: { id: existing.id },
        data: {
          status: 'pending',
          notedBy: userId,
          notes,
          rejectedBy: null,
          rejectedAt: null,
          rejectionReason: null,
        },
      });
      return { id: reopened.id, status: reopened.status, date: reopened.date, reopened: true };
    }

    if (existing) {
      throw new HttpException({ error: 'Liturgy already logged for this date' }, 409);
    }

    const record = await this.prisma.familyLiturgy.create({
      data: { studentId, schoolId: student.schoolId, date: liturgyDate, notedBy: userId, notes, status: 'pending' },
    });

    return { id: record.id, status: record.status, date: record.date, reopened: false };
  }

  async getLiturgyRecords(studentId: string, userId: string) {
    await this.verifyParent(userId, studentId);

    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { schoolId: true },
    });

    const [familyRecords, servantRecords] = await Promise.all([
      this.prisma.familyLiturgy.findMany({
        where: { studentId },
        orderBy: { date: 'desc' },
        take: 30,
      }),
      this.prisma.attendanceRecord.findMany({
        where: {
          studentId,
          attendedLiturgy: true,
          attendanceSession: { schoolId: student?.schoolId, deletedAt: null },
        },
        include: { attendanceSession: { select: { scheduledDate: true } } },
        orderBy: { attendanceSession: { scheduledDate: 'desc' } },
        take: 30,
      }),
    ]);

    const dateKey = (d: Date | string) => new Date(d).toISOString().split('T')[0];
    const merged = new Map<string, any>();

    for (const r of servantRecords) {
      const dk = dateKey(r.attendanceSession.scheduledDate);
      merged.set(dk, {
        id: r.id,
        date: r.attendanceSession.scheduledDate,
        status: 'verified',
        notes: null,
        servantNote: null,
        verifiedAt: r.recordedAt,
        rejectedAt: null,
        rejectionReason: null,
        createdAt: r.recordedAt,
        source: 'servant',
      });
    }
    for (const r of familyRecords) {
      const dk = dateKey(r.date);
      if (!merged.has(dk) || r.status === 'verified') {
        merged.set(dk, {
          id: r.id,
          date: r.date,
          status: r.status,
          notes: r.notes,
          servantNote: r.servantNote,
          verifiedAt: r.verifiedAt,
          rejectedAt: r.rejectedAt,
          rejectionReason: r.rejectionReason,
          createdAt: r.createdAt,
          source: 'family',
        });
      }
    }

    return [...merged.values()].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }

  async getMilestones(studentId: string, userId: string) {
    await this.verifyParent(userId, studentId);

    const [completedLessons, liturgies, badges] = await Promise.all([
      this.prisma.lessonProgress.findMany({
        where: { studentId, status: 'completed', completedAt: { not: null } },
        include: { lesson: { select: { id: true, title: true, titleAr: true } } },
        orderBy: { completedAt: 'desc' },
      }),
      this.prisma.familyLiturgy.findMany({
        where: { studentId, status: 'verified' },
        orderBy: { date: 'desc' },
      }),
      this.prisma.studentBadge.findMany({
        where: { studentId },
        include: { badge: { select: { id: true, name: true, nameAr: true, iconUrl: true } } },
        orderBy: { awardedAt: 'desc' },
      }),
    ]);

    const milestones: any[] = [];

    completedLessons.forEach(lp => {
      milestones.push({
        type: 'lesson',
        label: { en: `Memorized: ${lp.lesson.title}`, ar: `حفظ: ${lp.lesson.titleAr || lp.lesson.title}` },
        date: lp.completedAt!,
        icon: 'book',
        milestonePhotoUrl: lp.milestonePhotoUrl,
        milestoneCaption: lp.milestoneCaption,
      });
    });

    liturgies.forEach(r => {
      milestones.push({
        type: 'liturgy',
        label: { en: `Attended Divine Liturgy`, ar: `حضر القداس الإلهي` },
        date: r.date,
        icon: 'church',
        photoUrl: r.photoUrl,
        servantNote: r.servantNote,
      });
    });

    badges.forEach(sb => {
      milestones.push({
        type: 'badge',
        label: { en: `Earned badge: ${sb.badge.name}`, ar: `حصل على شارة: ${sb.badge.nameAr || sb.badge.name}` },
        date: sb.awardedAt,
        icon: 'award',
      });
    });

    milestones.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    return { milestones, totalCount: milestones.length };
  }

  async getArchiveData(studentId: string, userId: string) {
    await this.verifyParent(userId, studentId);

    const [student, completedLessons, liturgies, badges] = await Promise.all([
      this.prisma.student.findUnique({
        where: { id: studentId },
        select: { firstName: true, lastName: true, firstNameAr: true, lastNameAr: true, level: { select: { number: true, name: true } } },
      }),
      this.prisma.lessonProgress.findMany({
        where: { studentId, status: 'completed', completedAt: { not: null } },
        include: { lesson: { select: { id: true, title: true, titleAr: true } } },
        orderBy: { completedAt: 'desc' },
      }),
      this.prisma.familyLiturgy.findMany({
        where: { studentId, status: 'verified' },
        orderBy: { date: 'desc' },
      }),
      this.prisma.studentBadge.findMany({
        where: { studentId },
        include: { badge: { select: { id: true, name: true, nameAr: true } } },
        orderBy: { awardedAt: 'desc' },
      }),
    ]);

    const milestones: any[] = [];
    completedLessons.forEach(lp => {
      milestones.push({
        type: 'lesson',
        title: lp.lesson.titleAr || lp.lesson.title,
        date: lp.completedAt!,
        milestonePhotoUrl: lp.milestonePhotoUrl,
        milestoneCaption: lp.milestoneCaption,
      });
    });
    liturgies.forEach(r => {
      milestones.push({
        type: 'liturgy',
        title: 'Divine Liturgy',
        date: r.date,
        photoUrl: r.photoUrl,
        servantNote: r.servantNote,
      });
    });
    badges.forEach(sb => {
      milestones.push({
        type: 'badge',
        title: sb.badge.nameAr || sb.badge.name,
        date: sb.awardedAt,
      });
    });
    milestones.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    return {
      student: {
        name: student?.firstNameAr && student?.lastNameAr
          ? `${student.firstNameAr} ${student.lastNameAr}`
          : `${student?.firstName} ${student?.lastName}`,
        nameEn: `${student?.firstName} ${student?.lastName}`,
        level: student?.level ? `${student.level.name} (Level ${student.level.number})` : '',
      },
      stats: {
        lessonsCount: completedLessons.length,
        liturgiesCount: liturgies.length,
        badgesCount: badges.length,
      },
      milestones,
    };
  }

  async getTermReport(studentId: string, term: number, academicYearId: string | undefined, userId: string) {
    await this.verifyParent(userId, studentId);

    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { academicYearId: true, schoolId: true, levelId: true },
    });
    if (!student) throw new NotFoundException('Student not found');

    const yearId = academicYearId || student.academicYearId;
    const academicYear = await this.prisma.academicYear.findUnique({
      where: { id: yearId },
      select: { startDate: true, endDate: true, name: true },
    });
    if (!academicYear) throw new NotFoundException('Academic year not found');

    const yearStart = new Date(academicYear.startDate);
    const yearEnd = new Date(academicYear.endDate);
    const totalDays = (yearEnd.getTime() - yearStart.getTime()) / (1000 * 60 * 60 * 24);

    const termStart = new Date(yearStart.getTime() + (totalDays / 3) * (term - 1) * 86400000);
    const termEnd = term < 3
      ? new Date(yearStart.getTime() + (totalDays / 3) * term * 86400000)
      : yearEnd;

    const [completedLessons, liturgies, badges, practices, xpResult, attendanceRecords] = await Promise.all([
      this.prisma.lessonProgress.findMany({
        where: { studentId, status: 'completed', completedAt: { gte: termStart, lte: termEnd } },
        include: { lesson: { select: { id: true, title: true, titleAr: true } } },
        orderBy: { completedAt: 'asc' },
      }),
      this.prisma.familyLiturgy.findMany({
        where: { studentId, status: 'verified', date: { gte: termStart, lte: termEnd } },
        orderBy: { date: 'asc' },
      }),
      this.prisma.studentBadge.findMany({
        where: { studentId, awardedAt: { gte: termStart, lte: termEnd } },
        include: { badge: { select: { id: true, name: true, nameAr: true } } },
        orderBy: { awardedAt: 'asc' },
      }),
      this.prisma.familyPractice.findMany({
        where: { studentId, practicedAt: { gte: termStart, lte: termEnd } },
      }),
      this.prisma.xPTransaction.aggregate({
        where: { studentId },
        _sum: { amount: true },
      }),
      this.prisma.attendanceRecord.findMany({
        where: {
          studentId,
          attendanceSession: { scheduledDate: { gte: termStart, lte: termEnd }, deletedAt: null, OR: [{ notes: null }, { notes: { not: 'liturgy' } }] },
        },
        select: { status: true },
      }),
    ]);

    const totalXp = xpResult._sum.amount || 0;
    const presentCount = attendanceRecords.filter(r => r.status === 'present').length;
    const attendanceRate = attendanceRecords.length > 0
      ? Math.round((presentCount / attendanceRecords.length) * 100)
      : 0;

    return {
      studentId,
      academicYear: academicYear.name,
      term,
      period: { start: termStart, end: termEnd },
      hymns: completedLessons.map(lp => ({
        title: lp.lesson.title,
        titleAr: lp.lesson.titleAr,
        completedAt: lp.completedAt,
      })),
      liturgies: liturgies.map(r => ({ date: r.date })),
      badges: badges.map(sb => ({ name: sb.badge.name, nameAr: sb.badge.nameAr, awardedAt: sb.awardedAt })),
      practiceCount: practices.length,
      attendanceRate,
      totalXp,
      servantNote: null,
    };
  }

  private async verifyParent(userId: string, studentId: string) {
    // The student's own view of themselves reuses these aggregations rather than
    // reimplementing them — the parent portal was materially richer than the student's,
    // on exactly the same underlying data. There is no parent link to check in that case:
    // the student-portal guard has already bound the access key to the route and
    // re-derived the student id from the JWT claim before we get here.
    if (userId === STUDENT_SELF) return { student: { id: studentId } } as any;

    const parent = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
    const link = await this.prisma.studentParent.findUnique({
      where: { studentId_parentId: { studentId, parentId: userId } },
    });
    if (link) return link;
    const student = await this.prisma.student.findFirst({
      where: { id: studentId, parentEmail: parent?.email, deletedAt: null },
    });
    if (student) return { student } as any;
    throw new ForbiddenException('You are not a parent of this student');
  }

  async reportHomeAssessment(studentId: string, assessmentId: string, score: number, notes: string | undefined, userId: string) {
    await this.verifyParent(userId, studentId);
    const assessment = await this.prisma.assessment.findUnique({
      where: { id: assessmentId },
      select: { id: true, totalPoints: true, passingScore: true, title: true, schoolId: true, status: true, deletedAt: true },
    });
    // A report can only attach to a real, published assessment in the child's own school; any other
    // id would tie the child to work that was never theirs.
    const child = await this.prisma.student.findUnique({ where: { id: studentId }, select: { schoolId: true } });
    if (!assessment || assessment.deletedAt || assessment.status !== 'published' || !child || assessment.schoolId !== child.schoolId) {
      throw new NotFoundException('Assessment not found');
    }

    const totalPoints = Number(assessment.totalPoints);
    const maxScore = totalPoints || 100;
    const clampedScore = Math.max(0, Math.min(score, maxScore));
    const percentage = maxScore > 0 ? Math.round((clampedScore / maxScore) * 100) : 0;
    const passed = percentage >= Number(assessment.passingScore);

    const submission = await this.prisma.$transaction(async (tx) => {
      const sub = await tx.assessmentSubmission.create({
        data: {
          assessmentId,
          studentId,
          submissionType: 'parent_report',
          status: 'graded',
          metadata: { reportedBy: userId, notes, source: 'parent_home_practice' },
        },
      });
      await tx.grade.create({
        data: {
          submissionId: sub.id,
          score: clampedScore,
          maxScore,
          feedback: notes || `Reported by parent`,
          gradedBy: userId,
        },
      });
      return sub;
    });

    return {
      id: submission.id,
      assessmentId,
      score: clampedScore,
      maxScore,
      percentage,
      passed,
      title: assessment.title,
    };
  }
}
