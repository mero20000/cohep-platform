import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { SchoolResolver } from '../../common/utils/school-resolver';
import { StudentNotificationsService } from '../student-notifications/student-notifications.service';
import { AuditService } from '../audit/audit.service';
import { CreateBadgeDto, UpdateBadgeDto } from './dto/gamification.dto';
import { GAMIFICATION_CONSTANTS, BIRTHDAY_BADGE_RULE, birthdayBadgeName } from './gamification.constants';
import { localToday, studentBirthdayWindow } from '../../common/utils/birthday';

interface BadgeCheckResult {
  badgeId: string
  earned: boolean
  reason?: string
}

@Injectable()
export class GamificationService {
  constructor(
    private readonly prisma: PrismaService,
    private schoolResolver: SchoolResolver,
    private readonly studentNotifications: StudentNotificationsService,
    private readonly audit: AuditService,
  ) {}

  async getLeaderboard(schoolIdentifier: string, limit = 20, requestingUser?: any) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);

    const xpAggregates = await this.prisma.xPTransaction.groupBy({
      by: ['studentId'],
      where: { student: { schoolId, deletedAt: null } },
      _sum: { amount: true },
      orderBy: { _sum: { amount: 'desc' } },
      take: limit,
    });

    const studentIds = xpAggregates.map(x => x.studentId);

    const [students, badgeCounts] = await Promise.all([
      this.prisma.student.findMany({
        where: { id: { in: studentIds } },
        select: { id: true, firstName: true, lastName: true },
      }),
      this.prisma.studentBadge.groupBy({
        by: ['studentId'],
        where: { studentId: { in: studentIds } },
        _count: true,
      }),
    ]);

    const studentMap = new Map(students.map(s => [s.id, s]));
    const badgeMap = new Map(badgeCounts.map(b => [b.studentId, b._count]));

    const leaderboard = xpAggregates.map((entry, index) => {
      const student = studentMap.get(entry.studentId);
      const totalXp = entry._sum.amount || 0;
      const level = Math.floor(totalXp / GAMIFICATION_CONSTANTS.XP_PER_LEVEL) + 1;
      return {
        id: student?.id || entry.studentId,
        firstName: student?.firstName || 'Unknown',
        lastName: student?.lastName || '',
        xp: totalXp,
        level,
        streak: 0,
        rank: index + 1,
        badgeCount: badgeMap.get(entry.studentId) || 0,
      };
    });

    const roles: string[] = requestingUser?.roles ?? [];
    const isStaff = ['super_admin', 'admin', 'principal', 'curriculum_manager', 'servant', 'group_leader', 'level_leader']
      .some(r => roles.includes(r));
    if (!requestingUser || isStaff || !roles.includes('parent')) {
      return leaderboard;
    }

    // Parent-only caller (decision 4): top3 with minimal fields + own children full rows
    const parent = await this.prisma.user.findUnique({
      where: { id: requestingUser.id },
      select: { email: true },
    });
    const [links, emailStudents] = await Promise.all([
      this.prisma.studentParent.findMany({
        where: { parentId: requestingUser.id },
        select: { studentId: true },
      }),
      this.prisma.student.findMany({
        where: { parentEmail: parent?.email ?? '', schoolId, deletedAt: null },
        select: { id: true },
      }),
    ]);
    const childIds = new Set([...links.map(l => l.studentId), ...emailStudents.map(s => s.id)]);

    return {
      top3: leaderboard.slice(0, 3).map(row => ({
        rank: row.rank,
        firstName: row.firstName,
        lastInitial: (row.lastName || '').charAt(0),
        xp: row.xp,
      })),
      children: leaderboard.filter(row => childIds.has(row.id)),
    };
  }

  async getStudentStats(studentId: string) {
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student) throw new NotFoundException('Student not found');

    const [xpResult, badgeCount, recentTransactions] = await Promise.all([
      this.prisma.xPTransaction.aggregate({
        where: { studentId },
        _sum: { amount: true },
        _count: true,
      }),
      this.prisma.studentBadge.count({ where: { studentId } }),
      this.prisma.xPTransaction.findMany({
        where: { studentId },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: { createdAt: true },
      }),
    ]);

    let streak = 0;
    if (recentTransactions.length > 0) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      let currentDate = today;

      for (const tx of recentTransactions) {
        const txDate = new Date(tx.createdAt);
        txDate.setHours(0, 0, 0, 0);
        if (txDate.getTime() === currentDate.getTime()) {
          streak++;
          currentDate.setDate(currentDate.getDate() - 1);
        } else if (txDate.getTime() < currentDate.getTime()) {
          break;
        }
      }
    }

    const totalXp = xpResult._sum.amount || 0;
    const level = Math.floor(totalXp / 100) + 1;

    return {
      studentId,
      totalXp,
      badgeCount,
      streak,
      level,
      xpTransactions: xpResult._count,
    };
  }

  async getAllBadges(schoolIdentifier: string) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);
    return this.prisma.badge.findMany({
      where: { schoolId, isActive: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createBadge(data: CreateBadgeDto) {
    if (!data.schoolId) throw new BadRequestException('schoolId is required to create a badge');
    const schoolId = await this.schoolResolver.resolve(data.schoolId);
    return this.prisma.badge.create({
      data: {
        schoolId,
        name: data.name,
        description: data.description,
        category: data.category,
        iconUrl: data.iconUrl || '',
        xpReward: data.points || 0,
        criteria: (data.criteria || {}) as any,
        isActive: true,
        isSecret: false,
      },
    });
  }

  async updateBadge(id: string, data: UpdateBadgeDto, userSchoolId?: string) {
    const badge = await this.prisma.badge.findUnique({ where: { id } });
    if (!badge) throw new NotFoundException('Badge not found');
    if (userSchoolId && badge.schoolId !== userSchoolId) throw new BadRequestException('Cannot modify badge from another school');
    return this.prisma.badge.update({
      where: { id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.description !== undefined && { description: data.description }),
        ...(data.category !== undefined && { category: data.category }),
        ...(data.iconUrl !== undefined && { iconUrl: data.iconUrl }),
        ...(data.points !== undefined && { xpReward: data.points }),
        ...(data.criteria !== undefined && { criteria: data.criteria as any }),
      },
    });
  }

  async deleteBadge(id: string) {
    const badge = await this.prisma.badge.findUnique({ where: { id } });
    if (!badge) throw new NotFoundException('Badge not found');
    return this.prisma.badge.delete({ where: { id } });
  }

  /**
   * A student opens their birthday gift: this year's "Birthday Blessing" badge, which carries the XP
   * (so XP and badge are paid in one transaction). Allowed from the birthday until a week after it,
   * once per birthday year. Safe to call repeatedly: later calls report claimed:false and pay nothing.
   */
  async claimBirthdayGift(studentId: string) {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { id: true, schoolId: true, dateOfBirth: true, metadata: true, school: { select: { timezone: true } } },
    });
    if (!student) throw new NotFoundException('Student not found');
    if ((student.metadata as any)?.birthdayOptOut === true) {
      throw new BadRequestException('Birthday gifts are turned off for this student');
    }

    const window = studentBirthdayWindow(new Date(student.dateOfBirth), localToday(new Date(), student.school?.timezone || 'UTC'));
    if (!window || window.daysAway > 0 || window.daysAway < -7) {
      throw new BadRequestException('There is no birthday gift to open right now');
    }

    const name = birthdayBadgeName(window.year);
    let badge = await this.prisma.badge.findFirst({
      where: { schoolId: student.schoolId, name, criteria: { path: ['rule'], equals: BIRTHDAY_BADGE_RULE } },
    });
    if (!badge) {
      badge = await this.prisma.badge.create({
        data: {
          schoolId: student.schoolId,
          name,
          nameAr: `بركة عيد الميلاد ${window.year}`,
          description: 'A birthday blessing from your school and church.',
          descriptionAr: 'بركة عيد ميلاد من مدرستك وكنيستك.',
          iconUrl: 'cake',
          category: 'birthday',
          xpReward: GAMIFICATION_CONSTANTS.BIRTHDAY_GIFT_XP,
          isActive: true,
          isSecret: false,
          criteria: { rule: BIRTHDAY_BADGE_RULE, year: window.year },
        },
      });
    }

    const summary = { name: badge.name, nameAr: badge.nameAr, iconUrl: badge.iconUrl };
    const alreadyOwned = await this.prisma.studentBadge.findFirst({ where: { studentId, badgeId: badge.id } });
    if (alreadyOwned) return { claimed: false, xp: 0, badge: summary };

    try {
      await this.awardBadge(studentId, badge.id);
    } catch (err: any) {
      // A second tap racing the first: the badge is already theirs, nothing more to pay.
      if (err instanceof BadRequestException || err?.code === 'P2002') return { claimed: false, xp: 0, badge: summary };
      throw err;
    }
    return { claimed: true, xp: badge.xpReward, badge: summary };
  }

  async awardBadge(studentId: string, badgeId: string, awardedBy?: string) {
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student) throw new NotFoundException('Student not found');

    const badge = await this.prisma.badge.findUnique({ where: { id: badgeId } });
    if (!badge) throw new NotFoundException('Badge not found');

    // Atomic: badge create + XP award in one transaction
    const result = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.studentBadge.findFirst({
        where: { studentId, badgeId },
      });
      if (existing) throw new BadRequestException('Badge already awarded to this student');

      const sb = await tx.studentBadge.create({
        data: { studentId, badgeId, awardedBy },
        include: { badge: true, student: { select: { id: true, firstName: true, lastName: true } } },
      });

      if (badge.xpReward > 0) {
        // Inline XP award within the same transaction
        await tx.$executeRaw`SELECT id FROM students WHERE id = ${studentId} FOR UPDATE`;
        const rows: any[] = await tx.$queryRaw`SELECT COALESCE(SUM(amount), 0) AS balance FROM xp_transactions WHERE student_id = ${studentId}`;
        const currentBalance = Number(rows[0]?.balance ?? 0);
        const balanceAfter = currentBalance + badge.xpReward;
        await tx.xPTransaction.create({
          data: { studentId, amount: badge.xpReward, balanceAfter, type: 'badge_award', description: `Badge: ${badge.name}`, createdBy: awardedBy, referenceType: 'badge', referenceId: badgeId },
        });
        await tx.studentProgress.updateMany({ where: { studentId }, data: { totalXp: balanceAfter, currentLevel: Math.floor(balanceAfter / 100) + 1 } });
      }

      return sb;
    });

    // Notification is best-effort, outside the transaction
    await this.studentNotifications.notify({
      studentId,
      type: 'badge_awarded',
      title: 'You earned a badge',
      titleAr: 'لقد حصلت على شارة',
      body: badge.name,
      bodyAr: (badge as any).nameAr ?? badge.name,
      linkPath: '?tab=progress',
      referenceType: 'badge',
      referenceId: badge.id,
    }).catch(() => {});

    return result;
  }

  async revokeBadge(studentBadgeId: string, revokedBy?: string) {
    const studentBadge = await this.prisma.studentBadge.findUnique({
      where: { id: studentBadgeId },
      include: { badge: true },
    });
    if (!studentBadge) throw new NotFoundException('Student badge record not found');

    // Atomic: remove badge + reverse XP in one transaction
    await this.prisma.$transaction(async (tx) => {
      await tx.studentBadge.delete({ where: { id: studentBadgeId } });

      if (studentBadge.badge.xpReward > 0) {
        await tx.$executeRaw`SELECT id FROM students WHERE id = ${studentBadge.studentId} FOR UPDATE`;
        const rows: any[] = await tx.$queryRaw`SELECT COALESCE(SUM(amount), 0) AS balance FROM xp_transactions WHERE student_id = ${studentBadge.studentId}`;
        const currentBalance = Number(rows[0]?.balance ?? 0);
        const balanceAfter = Math.max(0, currentBalance - studentBadge.badge.xpReward);
        await tx.xPTransaction.create({
          data: {
            studentId: studentBadge.studentId,
            amount: -studentBadge.badge.xpReward,
            balanceAfter,
            type: 'badge_revoke',
            description: `Badge revoked: ${studentBadge.badge.name}`,
            createdBy: revokedBy,
            referenceType: 'badge',
            referenceId: studentBadge.badge.id,
          },
        });
        await tx.studentProgress.updateMany({ where: { studentId: studentBadge.studentId }, data: { totalXp: balanceAfter, currentLevel: Math.floor(balanceAfter / 100) + 1 } });
      }
    });

    return { success: true };
  }

  // ── Badge Computation Engine ──

  async computeBadgesForStudent(studentId: string, badgeId?: string, forceRecheck = false): Promise<{ awarded: number; total: number }> {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      select: { id: true, schoolId: true, groupId: true },
    });
    if (!student) throw new NotFoundException('Student not found');

    const badges = badgeId
      ? [await this.prisma.badge.findUnique({ where: { id: badgeId } })].filter(Boolean)
      : await this.prisma.badge.findMany({ where: { schoolId: student.schoolId, isActive: true } });

    let awarded = 0;
    // When forceRecheck is true (called after attendance deletion), first revoke
    // any badge the student currently owns that no longer qualifies, then award
    // freshly-qualifying ones. This keeps gamification in sync with reality.
    if (forceRecheck) {
      // Load each owned badge with its definition in one query. This must not be
      // built from `badges`: owned badges may be inactive or outside that list.
      const owned = await this.prisma.studentBadge.findMany({ where: { studentId }, include: { badge: true } });
      for (const sb of owned) {
        const badge = sb.badge;
        if (!badge) continue;
        // Birthday badges are granted by opening the gift, not earned by criteria: never revoke them here.
        if ((badge.criteria as any)?.rule === BIRTHDAY_BADGE_RULE) continue;
        const result = await this.checkBadgeCriterion(student, badge);
        if (!result.earned) {
          await this.prisma.$transaction(async (tx) => {
            await tx.studentBadge.deleteMany({ where: { studentId, badgeId: sb.badgeId } });
            if (badge.xpReward > 0) {
              const agg = await tx.xPTransaction.aggregate({ where: { studentId }, _sum: { amount: true } });
              const current = Number(agg._sum.amount || 0);
              const newBalance = Math.max(0, current - badge.xpReward);
              await tx.xPTransaction.create({ data: { studentId, amount: -badge.xpReward, balanceAfter: newBalance, type: 'badge_revoke', description: `Badge revoked: ${badge.name}` } });
              await tx.studentProgress.updateMany({ where: { studentId }, data: { totalXp: newBalance, currentLevel: Math.floor(newBalance / 100) + 1 } });
            }
          }).catch(() => {});
        }
      }
    }

    // Snapshot ownership once, AFTER any forceRecheck revocations above, so that
    // just-revoked badges are re-evaluated. The in-transaction findFirst below
    // remains the idempotency guard against concurrent awards.
    const ownedIds = new Set(
      (await this.prisma.studentBadge.findMany({ where: { studentId }, select: { badgeId: true } }))
        .map(o => o.badgeId),
    );

    for (const badge of badges) {
      if (!badge) continue;
      if (ownedIds.has(badge.id)) continue;

      const result = await this.checkBadgeCriterion(student, badge);
      if (result.earned) {
        try {
          await this.prisma.$transaction(async (tx) => {
            const existing = await tx.studentBadge.findFirst({ where: { studentId, badgeId: badge.id } });
            if (existing) return; // already awarded (idempotent)

            await tx.studentBadge.create({
              data: {
                studentId,
                badgeId: badge.id,
                reason: result.reason || undefined,
              },
            });
            if (badge.xpReward > 0) {
              await tx.$executeRaw`SELECT id FROM students WHERE id = ${studentId} FOR UPDATE`;
              const rows: any[] = await tx.$queryRaw`SELECT COALESCE(SUM(amount), 0) AS balance FROM xp_transactions WHERE student_id = ${studentId}`;
              const currentBalance = Number(rows[0]?.balance ?? 0);
              const balanceAfter = currentBalance + badge.xpReward;
              await tx.xPTransaction.create({
                data: { studentId, amount: badge.xpReward, balanceAfter, type: 'badge_award', description: `Badge: ${badge.name} — ${result.reason || ''}`.replace(/\s+/g, ' ').trim(), createdBy: 'system', referenceType: 'badge', referenceId: badge.id },
              });
              await tx.studentProgress.updateMany({ where: { studentId }, data: { totalXp: balanceAfter, currentLevel: Math.floor(balanceAfter / 100) + 1 } });
            }
          });
          awarded++;
        } catch (error) {
          // Log error but continue: duplicate constraint or transient failure
          console.warn(`Failed to award badge ${badge.id} to student ${studentId}:`, error instanceof Error ? error.message : error);
        }
      }
    }
    return { awarded, total: badges.length };
  }

  private async checkBadgeCriterion(student: { id: string; schoolId: string; groupId: string | null }, badge: any): Promise<BadgeCheckResult> {
    const criteria = (badge.criteria || {}) as Record<string, any>;
    const rule = criteria.rule as string;

    if (!rule) {
      console.warn(`Badge ${badge.id} has no criteria rule defined`);
      return { badgeId: badge.id, earned: false };
    }

    switch (rule) {
      case BIRTHDAY_BADGE_RULE:
        // Granted only by claimBirthdayGift; never auto-awarded.
        return { badgeId: badge.id, earned: false };
      case 'perfect_week':
        return this.checkPerfectWeek(student);
      case 'perfect_month':
        return this.checkPerfectMonth(student);
      case 'behavior_streak':
        return this.checkBehaviorStreak(student, criteria.count as number ?? GAMIFICATION_CONSTANTS.BEHAVIOR_STREAK_DEFAULT);
      case 'participation_total':
        return this.checkParticipationTotal(student, criteria.count as number ?? GAMIFICATION_CONSTANTS.PARTICIPATION_TOTAL_DEFAULT);
      case 'liturgy_total':
        return this.checkLiturgyTotal(student, criteria.count as number ?? 5);
      case 'attendance_total':
        return this.checkAttendanceTotal(student, criteria.count as number ?? 50);
      case 'attendance_streak':
        return this.checkAttendanceStreak(student, criteria.weeks as number ?? 4);
      case 'points_total':
        return this.checkPointsTotal(student, criteria.points as number ?? 500);
      case 'attendance_improvement':
        return this.checkAttendanceImprovement(student, criteria.percent as number ?? 15);
      case 'assessment_perfect':
        return this.checkAssessmentPerfect(student);
      case 'xp_total':
        return this.checkXpTotal(student, criteria.xp as number ?? 1000);
      case 'practice_total':
        return this.checkPracticeTotal(student, criteria.count as number ?? 5);
      case 'practice_streak':
        return this.checkPracticeStreak(student, criteria.weeks as number ?? 3);
      case 'subject_items_passed':
        return this.checkSubjectItemsPassed(student, criteria.count as number ?? 5);
      case 'recordings_submitted':
        return this.checkRecordingsSubmitted(student, criteria.count as number ?? 5);
      case 'assessment_streak':
        return this.checkAssessmentStreak(student, criteria.count as number ?? 3);
      case 'parent_reports_total':
        return this.checkParentReportsTotal(student, criteria.count as number ?? 3);
      default:
        console.warn(`Badge ${badge.id} has unknown criterion rule: ${rule}`);
        return { badgeId: badge.id, earned: false };
    }
  }

  private async checkPerfectWeek(student: { id: string; groupId: string | null }): Promise<BadgeCheckResult> {
    const now = new Date();
    const dayOfWeek = now.getDay();
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1));
    startOfWeek.setHours(0, 0, 0, 0);

    const sessions = await this.prisma.attendanceSession.findMany({
      where: {
        groupId: student.groupId ?? undefined,
        scheduledDate: { gte: startOfWeek, lt: now },
        status: 'completed',
        deletedAt: null,
      },
      select: { id: true },
    });
    if (sessions.length === 0) return { badgeId: '', earned: false };

    const records = await this.prisma.attendanceRecord.findMany({
      where: {
        studentId: student.id,
        attendanceSessionId: { in: sessions.map(s => s.id) },
      },
      select: { status: true },
    });
    if (records.length === 0) return { badgeId: '', earned: false };
    const allPresent = records.every(r => r.status === 'present' || r.status === 'late');
    return {
      badgeId: '',
      earned: allPresent,
      reason: allPresent ? `Attended ${records.length}/${sessions.length} sessions this week` : undefined,
    };
  }

  private async checkPerfectMonth(student: { id: string; groupId: string | null }): Promise<BadgeCheckResult> {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const sessions = await this.prisma.attendanceSession.findMany({
      where: {
        groupId: student.groupId ?? undefined,
        scheduledDate: { gte: startOfMonth, lt: now },
        status: 'completed',
        deletedAt: null,
      },
      select: { id: true },
    });
    if (sessions.length === 0) return { badgeId: '', earned: false };

    const records = await this.prisma.attendanceRecord.findMany({
      where: { studentId: student.id, attendanceSessionId: { in: sessions.map(s => s.id) } },
      select: { status: true },
    });
    if (records.length === 0) return { badgeId: '', earned: false };
    const allPresent = records.every(r => r.status === 'present' || r.status === 'late');
    return {
      badgeId: '',
      earned: allPresent,
      reason: allPresent ? `Perfect attendance this month (${records.length}/${sessions.length})` : undefined,
    };
  }

  private async checkBehaviorStreak(student: { id: string }, consecutive: number): Promise<BadgeCheckResult> {
    const records = await this.prisma.attendanceRecord.findMany({
      where: { studentId: student.id, behavior: { not: null }, attendanceSession: { deletedAt: null } },
      orderBy: { attendanceSession: { scheduledDate: 'desc' } },
      select: { behavior: true, attendanceSession: { select: { scheduledDate: true } } },
      take: 50,
    });
    if (records.length < consecutive) return { badgeId: '', earned: false };

    let streak = 0;
    for (const r of records) {
      if ((r.behavior ?? 0) >= 5) {
        streak++;
        if (streak >= consecutive) break;
      } else {
        streak = 0;
      }
    }
    if (streak >= consecutive) {
      return { badgeId: '', earned: true, reason: `Behavior score 5/5 for ${consecutive} consecutive sessions` };
    }
    return { badgeId: '', earned: false };
  }

  private async checkParticipationTotal(student: { id: string }, count: number): Promise<BadgeCheckResult> {
    const total = await this.prisma.attendanceRecord.count({
      where: { studentId: student.id, participation: { gte: 5 } },
    });
    return {
      badgeId: '',
      earned: total >= count,
      reason: total >= count ? `${total} sessions with perfect participation` : undefined,
    };
  }

  private async checkLiturgyTotal(student: { id: string }, count: number): Promise<BadgeCheckResult> {
    // Liturgy attendance has two legitimate sources that both count toward the same
    // total: a servant's own roll-call at a liturgy session (attendedLiturgy on
    // AttendanceRecord), and a parent-logged claim once a servant has verified it
    // (FamilyLiturgy.status === 'verified'). Unverified family claims do not count.
    const [attended, verifiedFamily] = await Promise.all([
      this.prisma.attendanceRecord.count({
        where: { studentId: student.id, attendedLiturgy: true },
      }),
      this.prisma.familyLiturgy.count({
        where: { studentId: student.id, status: 'verified' },
      }),
    ]);
    const total = attended + verifiedFamily;
    return {
      badgeId: '',
      earned: total >= count,
      reason: total >= count ? `Attended liturgy ${total} times` : undefined,
    };
  }

  private async checkAttendanceTotal(student: { id: string }, count: number): Promise<BadgeCheckResult> {
    const total = await this.prisma.attendanceRecord.count({
      where: { studentId: student.id, status: 'present' },
    });
    return {
      badgeId: '',
      earned: total >= count,
      reason: total >= count ? `Attended ${total} sessions total` : undefined,
    };
  }

  private async checkAttendanceStreak(student: { id: string; groupId: string | null }, weeks: number): Promise<BadgeCheckResult> {
    const now = new Date();
    const pastWeeks: { start: Date; end: Date }[] = [];
    for (let w = 0; w < weeks; w++) {
      const end = new Date(now);
      end.setDate(end.getDate() - w * 7);
      const start = new Date(end);
      start.setDate(start.getDate() - 7);
      pastWeeks.push({ start, end });
    }

    for (const week of pastWeeks) {
      const sessions = await this.prisma.attendanceSession.findMany({
        where: {
          groupId: student.groupId ?? undefined,
          scheduledDate: { gte: week.start, lt: week.end },
          status: 'completed',
          deletedAt: null,
        },
        select: { id: true },
      });
      if (sessions.length === 0) continue;

      const records = await this.prisma.attendanceRecord.findMany({
        where: { studentId: student.id, attendanceSessionId: { in: sessions.map(s => s.id) } },
        select: { status: true },
      });
      const attended = records.some(r => r.status === 'present' || r.status === 'late');
      if (!attended) return { badgeId: '', earned: false };
    }
    return { badgeId: '', earned: true, reason: `Attended at least one session each week for ${weeks} weeks` };
  }

  private async checkPointsTotal(student: { id: string; schoolId: string }, points: number): Promise<BadgeCheckResult> {
    const [attRecords, pointConfig] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: { studentId: student.id },
        select: { status: true, behavior: true, participation: true, attendedLiturgy: true },
      }),
      this.prisma.systemConfig.findUnique({
        where: { schoolId_key: { schoolId: student.schoolId, key: 'point_rules' } },
        select: { value: true },
      }),
    ]);
    const rules: any = (pointConfig?.value as any) || {};
    const presentPoints = rules.presentPoints ?? GAMIFICATION_CONSTANTS.PRESENT_POINTS_DEFAULT;
    const latePoints = rules.latePoints ?? GAMIFICATION_CONSTANTS.LATE_POINTS_DEFAULT;
    const absentPoints = rules.absentPoints ?? GAMIFICATION_CONSTANTS.ABSENT_POINTS_DEFAULT;
    const excusedPoints = rules.excusedPoints ?? GAMIFICATION_CONSTANTS.EXCUSED_POINTS_DEFAULT;
    const liturgyPoints = rules.liturgyPoints ?? GAMIFICATION_CONSTANTS.LITURGY_POINTS_DEFAULT;
    const behaviorMult = rules.behaviorMultiplier ?? GAMIFICATION_CONSTANTS.BEHAVIOR_MULTIPLIER_DEFAULT;
    const participationMult = rules.participationMultiplier ?? GAMIFICATION_CONSTANTS.PARTICIPATION_MULTIPLIER_DEFAULT;
    const totalPoints = attRecords.reduce((sum: number, r: any) => {
      let s = 0;
      if (r.status === 'present') s += presentPoints;
      else if (r.status === 'late') s += latePoints;
      else if (r.status === 'absent') s += absentPoints;
      else if (r.status === 'excused') s += excusedPoints;
      if (r.behavior) s += r.behavior * behaviorMult;
      if (r.participation) s += r.participation * participationMult;
      if (r.attendedLiturgy) s += liturgyPoints;
      return sum + s;
    }, 0);
    return {
      badgeId: '',
      earned: totalPoints >= points,
      reason: totalPoints >= points ? `Accumulated ${totalPoints} total points` : undefined,
    };
  }

  private async checkAttendanceImprovement(student: { id: string; groupId: string | null }, percent: number): Promise<BadgeCheckResult> {
    const now = new Date();
    const startThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const endLastMonth = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);

    const countRate = async (from: Date, to: Date) => {
      const sessions = await this.prisma.attendanceSession.findMany({
        where: {
          groupId: student.groupId ?? undefined,
          scheduledDate: { gte: from, lte: to },
          status: 'completed',
          deletedAt: null,
        },
        select: { id: true },
      });
      if (sessions.length === 0) return 0;
      const records = await this.prisma.attendanceRecord.findMany({
        where: { studentId: student.id, attendanceSessionId: { in: sessions.map(s => s.id) } },
        select: { status: true },
      });
      if (records.length === 0) return 0;
      const present = records.filter(r => r.status === 'present' || r.status === 'late').length;
      return present / records.length;
    };

    const [currentRate, lastRate] = await Promise.all([
      countRate(startThisMonth, now),
      countRate(startLastMonth, endLastMonth),
    ]);
    if (lastRate === 0) return { badgeId: '', earned: false };
    const improvement = ((currentRate - lastRate) / lastRate) * 100;
    return {
      badgeId: '',
      earned: improvement >= percent,
      reason: improvement >= percent ? `Attendance improved by ${Math.round(improvement)}%` : undefined,
    };
  }

  private async checkAssessmentPerfect(student: { id: string }): Promise<BadgeCheckResult> {
    const submissions = await this.prisma.assessmentSubmission.findMany({
      where: { studentId: student.id, status: 'submitted' },
      select: {
        id: true,
        grades: { select: { score: true, maxScore: true } },
      },
      take: 50,
    });
    for (const sub of submissions) {
      if (sub.grades.length === 0) continue;
      const allPerfect = sub.grades.every(g => Number(g.score) >= Number(g.maxScore));
      if (allPerfect) {
        return { badgeId: '', earned: true, reason: 'Scored 100% on an assessment' };
      }
    }
    return { badgeId: '', earned: false };
  }

  private async checkXpTotal(student: { id: string }, xp: number): Promise<BadgeCheckResult> {
    const result = await this.prisma.xPTransaction.aggregate({
      where: { studentId: student.id },
      _sum: { amount: true },
    });
    const total = result._sum.amount || 0;
    return {
      badgeId: '',
      earned: total >= xp,
      reason: total >= xp ? `Earned ${total} XP total` : undefined,
    };
  }

  private async checkPracticeTotal(student: { id: string }, count: number): Promise<BadgeCheckResult> {
    const total = await this.prisma.familyPractice.count({ where: { studentId: student.id } });
    return {
      badgeId: '',
      earned: total >= count,
      reason: total >= count ? `Practiced ${total} times` : undefined,
    };
  }

  private async checkPracticeStreak(student: { id: string }, weeks: number): Promise<BadgeCheckResult> {
    const now = new Date();
    const startOfThisWeek = new Date(now);
    startOfThisWeek.setDate(now.getDate() - now.getDay()); // Sunday
    startOfThisWeek.setHours(0, 0, 0, 0);

    let consecutiveWeeks = 0;

    // Check backwards from this week
    for (let weekOffset = 0; weekOffset < weeks + 2; weekOffset++) {
      const weekStart = new Date(startOfThisWeek);
      weekStart.setDate(startOfThisWeek.getDate() - weekOffset * 7);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekStart.getDate() + 6);
      weekEnd.setHours(23, 59, 59, 999);

      const count = await this.prisma.familyPractice.count({
        where: { studentId: student.id, practicedAt: { gte: weekStart, lte: weekEnd } },
      });

      if (count > 0) {
        consecutiveWeeks++;
      } else {
        // Streak broken
        break;
      }

      if (consecutiveWeeks >= weeks) break;
    }

    return {
      badgeId: '',
      earned: consecutiveWeeks >= weeks,
      reason: consecutiveWeeks >= weeks ? `Practiced for ${consecutiveWeeks} consecutive weeks` : undefined,
    };
  }

  private async checkSubjectItemsPassed(student: { id: string }, count: number): Promise<BadgeCheckResult> {
    const total = await this.prisma.studentSubjectPass.count({ where: { studentId: student.id } });
    return {
      badgeId: '',
      earned: total >= count,
      reason: total >= count ? `Passed ${total} subject items` : undefined,
    };
  }

  private async checkRecordingsSubmitted(student: { id: string }, count: number): Promise<BadgeCheckResult> {
    const total = await this.prisma.hymnPracticeSession.count({
      where: { studentId: student.id, recordingUrl: { not: null } },
    });
    return {
      badgeId: '',
      earned: total >= count,
      reason: total >= count ? `Submitted ${total} recordings` : undefined,
    };
  }

  private async checkAssessmentStreak(student: { id: string }, count: number): Promise<BadgeCheckResult> {
    const submissions = await this.prisma.assessmentSubmission.findMany({
      where: { studentId: student.id },
      select: {
        grades: { select: { score: true, maxScore: true } },
        assessment: { select: { passingScore: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: count,
    });
    if (submissions.length < count) return { badgeId: '', earned: false };

    const allPassed = submissions.every(sub => {
      if (sub.grades.length === 0) return false;
      const total = sub.grades.reduce((s, g) => s + Number(g.score), 0);
      const max = sub.grades.reduce((s, g) => s + Number(g.maxScore), 0);
      const pct = max > 0 ? (total / max) * 100 : 0;
      return pct >= Number(sub.assessment.passingScore);
    });

    return {
      badgeId: '',
      earned: allPassed,
      reason: allPassed ? `Passed ${count} consecutive assessments` : undefined,
    };
  }

  private async checkParentReportsTotal(student: { id: string }, count: number): Promise<BadgeCheckResult> {
    const total = await this.prisma.assessmentSubmission.count({
      where: { studentId: student.id, metadata: { path: ['source'], equals: 'parent_home_practice' } },
    });
    return {
      badgeId: '',
      earned: total >= count,
      reason: total >= count ? `Parent reported ${total} assessments` : undefined,
    };
  }

  async computeAllBadges(schoolIdentifier: string): Promise<{ total: number; awarded: number; errors: number }> {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);
    const students = await this.prisma.student.findMany({
      where: { schoolId, deletedAt: null },
      select: { id: true },
    });

    // M15: process students concurrently with a bounded pool to avoid slow serial
    // runs on large schools while still capping DB load.
    const CONCURRENCY = 5;
    const results = await this.studentBadgeWorker(students, CONCURRENCY);

    let awarded = 0;
    let errors = 0;
    for (const r of results) {
      if (r.status === 'fulfilled') {
        awarded += r.value.awarded;
      } else {
        errors++;
      }
    }
    return { total: students.length, awarded, errors };
  }

  private async studentBadgeWorker(
    students: { id: string }[],
    concurrency: number,
  ): Promise<PromiseSettledResult<{ awarded: number }>[]> {
    const results: PromiseSettledResult<{ awarded: number }>[] = [];
    let index = 0;
    let completed = 0;
    return new Promise(resolve => {
      const runWorker = async () => {
        while (index < students.length) {
          const i = index++;
          try {
            const result = await this.computeBadgesForStudent(students[i].id);
            results.push({ status: 'fulfilled', value: { awarded: result.awarded } });
          } catch (err) {
            results.push({ status: 'rejected', reason: err });
          }
          completed++;
          if (completed === students.length) resolve(results);
        }
      };
      const n = Math.min(concurrency, Math.max(students.length, 1));
      for (let w = 0; w < n; w++) void runWorker();
    });
  }

  async addXp(studentId: string, amount: number, type: string, description?: string, createdBy?: string) {
    return this.prisma.$transaction(async tx => {
      const student = await tx.student.findUnique({ where: { id: studentId } });
      if (!student) throw new NotFoundException('Student not found');

      // M14: serialize concurrent awards for the same student by locking the
      // student row, then recompute the balance inside the same transaction so
      // read-modify-write is atomic.
      await tx.$queryRawUnsafe('SELECT id FROM students WHERE id = $1 FOR UPDATE', studentId);

      const currentBalance = await tx.xPTransaction.aggregate({
        where: { studentId },
        _sum: { amount: true },
      });

      const balanceAfter = (currentBalance._sum.amount || 0) + amount;

      const transaction = await tx.xPTransaction.create({
        data: {
          studentId,
          amount,
          balanceAfter,
          type,
          description,
          createdBy,
        },
      });

      // Sync StudentProgress.totalXp if it exists
      await tx.studentProgress.updateMany({
        where: { studentId },
        data: { totalXp: balanceAfter },
      }).catch(() => {}); // Ignore if no progress record exists

      return transaction;
    });
  }

  async awardAttendanceXp(
    studentId: string,
    sessionId: string,
    status: string,
    schoolId: string,
  ) {
    if (status !== 'present' && status !== 'late') return;

    const existing = await this.prisma.xPTransaction.findFirst({
      where: { studentId, referenceType: 'attendance_session', referenceId: sessionId },
    });
    if (existing) return;

    const pointConfig = await this.prisma.systemConfig.findUnique({
      where: { schoolId_key: { schoolId, key: 'point_rules' } },
      select: { value: true },
    });
    const rules: any = (pointConfig?.value as any) || {};
    const xpPresent = rules.attendanceXpPresent ?? GAMIFICATION_CONSTANTS.ATTENDANCE_XP_PRESENT;
    const xpLate = rules.attendanceXpLate ?? GAMIFICATION_CONSTANTS.ATTENDANCE_XP_LATE;
    const amount = status === 'present' ? xpPresent : xpLate;

    await this.prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT id FROM students WHERE id = $1 FOR UPDATE', studentId);
      const agg = await tx.xPTransaction.aggregate({ where: { studentId }, _sum: { amount: true } });
      const balanceAfter = (agg._sum.amount || 0) + amount;
      await tx.xPTransaction.create({
        data: {
          studentId, amount, balanceAfter,
          type: 'attendance',
          description: status === 'present' ? 'Attendance: Present' : 'Attendance: Late',
          referenceType: 'attendance_session',
          referenceId: sessionId,
        },
      });
      await tx.studentProgress.updateMany({
        where: { studentId },
        data: { totalXp: balanceAfter, currentLevel: Math.floor(balanceAfter / GAMIFICATION_CONSTANTS.XP_PER_LEVEL) + 1 },
      }).catch(() => {});
    });

    await this.checkAndAwardStreakBonus(studentId, schoolId);
  }

  private async checkAndAwardStreakBonus(studentId: string, schoolId: string) {
    const now = new Date();
    const weeksNeeded = GAMIFICATION_CONSTANTS.STREAK_BONUS_WEEKS;
    const lookbackStart = new Date(now);
    lookbackStart.setDate(lookbackStart.getDate() - weeksNeeded * 7);

    const sessions = await this.prisma.attendanceRecord.findMany({
      where: {
        studentId,
        status: { in: ['present', 'late'] },
        attendanceSession: { scheduledDate: { gte: lookbackStart }, deletedAt: null },
      },
      include: { attendanceSession: { select: { scheduledDate: true } } },
      orderBy: { attendanceSession: { scheduledDate: 'desc' } },
    });

    const weekSet = new Set<string>();
    for (const s of sessions) {
      const d = new Date(s.attendanceSession.scheduledDate);
      const year = d.getFullYear();
      const jan1 = new Date(year, 0, 1);
      const weekNum = Math.ceil(((d.getTime() - jan1.getTime()) / 86400000 + jan1.getDay() + 1) / 7);
      weekSet.add(`${year}-W${weekNum}`);
    }

    if (weekSet.size < weeksNeeded) return;

    const currentWeek = (() => {
      const d = now;
      const year = d.getFullYear();
      const jan1 = new Date(year, 0, 1);
      const weekNum = Math.ceil(((d.getTime() - jan1.getTime()) / 86400000 + jan1.getDay() + 1) / 7);
      return `${year}-W${weekNum}`;
    })();

    let consecutive = 0;
    const d = new Date(now);
    for (let i = 0; i < weeksNeeded; i++) {
      const year = d.getFullYear();
      const jan1 = new Date(year, 0, 1);
      const weekNum = Math.ceil(((d.getTime() - jan1.getTime()) / 86400000 + jan1.getDay() + 1) / 7);
      const key = `${year}-W${weekNum}`;
      if (weekSet.has(key)) {
        consecutive++;
      } else {
        break;
      }
      d.setDate(d.getDate() - 7);
    }

    if (consecutive < weeksNeeded) return;

    const bonusRef = `streak-${currentWeek}`;
    const existing = await this.prisma.xPTransaction.findFirst({
      where: { studentId, referenceType: 'streak_bonus', referenceId: bonusRef },
    });
    if (existing) return;

    await this.addXp(
      studentId,
      GAMIFICATION_CONSTANTS.STREAK_BONUS_XP,
      'streak_bonus',
      `${consecutive}-week attendance streak bonus`,
    );
  }

  async getStudentBadges(studentId: string) {
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student) throw new NotFoundException('Student not found');

    return this.prisma.studentBadge.findMany({
      where: { studentId },
      include: { badge: true },
      orderBy: { awardedAt: 'desc' },
    });
  }

  async getBadgeStudents(badgeId: string) {
    const badge = await this.prisma.badge.findUnique({ where: { id: badgeId } });
    if (!badge) throw new NotFoundException('Badge not found');

    const studentBadges = await this.prisma.studentBadge.findMany({
      where: { badgeId },
      include: {
        student: {
          select: { id: true, firstName: true, lastName: true, groupId: true },
        },
      },
      orderBy: { awardedAt: 'desc' },
    });

    return {
      badge: {
        id: badge.id,
        name: badge.name,
        description: badge.description,
        category: badge.category,
        iconUrl: badge.iconUrl,
        xpReward: badge.xpReward,
      },
      totalStudents: studentBadges.length,
      students: studentBadges.map(sb => ({
        studentId: sb.student.id,
        firstName: sb.student.firstName,
        lastName: sb.student.lastName,
        groupId: sb.student.groupId,
        awardedAt: sb.awardedAt,
      })),
    };
  }

  async getStudentTransactions(studentId: string, skip = 0, take = 50) {
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student) throw new NotFoundException('Student not found');

    const [items, total] = await Promise.all([
      this.prisma.xPTransaction.findMany({
        where: { studentId },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.xPTransaction.count({ where: { studentId } }),
    ]);

    return { items, total, skip, take };
  }

  async resetLeaderboard(schoolIdentifier: string) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);
    const students = await this.prisma.student.findMany({
      where: { schoolId, deletedAt: null },
      select: { id: true },
    });
    const ids = students.map(s => s.id);
    await this.prisma.xPTransaction.deleteMany({ where: { studentId: { in: ids } } });
    return { message: `Leaderboard reset for ${ids.length} students` };
  }

  // ── Personal Growth Mirror ─────────────────────────────────────────────

  async getPersonalGrowthMirror(studentId: string) {
    const student = await this.prisma.student.findUnique({
      where: { id: studentId },
      include: { level: { select: { number: true, name: true } } },
    });
    if (!student) throw new NotFoundException('Student not found');

    // All date boundaries are computed up front so the independent queries
    // below can run in parallel.
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    const oneMonthAgo = new Date(new Date().setMonth(new Date().getMonth() - 1));
    const today = new Date();
    const startThisMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    const startLastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const endLastMonth = new Date(today.getFullYear(), today.getMonth(), 0);

    const [
      allTx,
      totalXpResult,
      oneMonthAgoXpResult,
      thisMonthAtt,
      lastMonthAtt,
      passedThisMonth,
      passedLastMonth,
      badgeTimeline,
    ] = await Promise.all([
      // XP per calendar month (last 6 months)
      this.prisma.xPTransaction.findMany({
        where: { studentId, createdAt: { gte: sixMonthsAgo } },
        select: { amount: true, createdAt: true, type: true },
        orderBy: { createdAt: 'asc' },
      }),
      // Running XP total now vs one month ago
      this.prisma.xPTransaction.aggregate({
        where: { studentId },
        _sum: { amount: true },
      }),
      this.prisma.xPTransaction.aggregate({
        where: { studentId, createdAt: { lt: oneMonthAgo } },
        _sum: { amount: true },
      }),
      // Attendance rate this month vs last month
      this.prisma.attendanceRecord.findMany({
        where: { studentId, attendanceSession: { scheduledDate: { gte: startThisMonth }, deletedAt: null } },
        select: { status: true },
      }),
      this.prisma.attendanceRecord.findMany({
        where: { studentId, attendanceSession: { scheduledDate: { gte: startLastMonth, lte: endLastMonth }, deletedAt: null } },
        select: { status: true },
      }),
      // Assessments passed this month vs last
      this.prisma.assessmentSubmission.count({
        where: {
          studentId, status: 'submitted',
          createdAt: { gte: startThisMonth },
          grades: { some: { score: { gt: 0 } } },
        },
      }),
      this.prisma.assessmentSubmission.count({
        where: {
          studentId, status: 'submitted',
          createdAt: { gte: startLastMonth, lte: endLastMonth },
          grades: { some: { score: { gt: 0 } } },
        },
      }),
      // Badges timeline
      this.prisma.studentBadge.findMany({
        where: { studentId },
        include: { badge: { select: { name: true, category: true, iconUrl: true } } },
        orderBy: { awardedAt: 'asc' },
      }),
    ]);

    // Bucket by month
    const monthMap: Record<string, number> = {};
    for (const tx of allTx) {
      const key = `${tx.createdAt.getFullYear()}-${String(tx.createdAt.getMonth() + 1).padStart(2, '0')}`;
      monthMap[key] = (monthMap[key] || 0) + tx.amount;
    }
    const monthlyXp = Object.entries(monthMap).map(([month, xp]) => ({ month, xp }));

    const totalXp = totalXpResult._sum.amount || 0;
    const xpOneMonthAgo = oneMonthAgoXpResult._sum.amount || 0;
    const xpGainedThisMonth = totalXp - xpOneMonthAgo;
    const growthPercent = xpOneMonthAgo > 0
      ? Math.round(((totalXp - xpOneMonthAgo) / xpOneMonthAgo) * 100)
      : 0;

    const rate = (recs: { status: string }[]) => {
      if (!recs.length) return 0;
      return Math.round(recs.filter(r => r.status === 'present' || r.status === 'late').length / recs.length * 100);
    };
    const thisMonthRate = rate(thisMonthAtt);
    const lastMonthRate = rate(lastMonthAtt);
    const attendanceImprovement = thisMonthRate - lastMonthRate;

    return {
      studentId,
      levelNumber: student.level?.number,
      levelName: student.level?.name,
      totalXp,
      xpOneMonthAgo,
      xpGainedThisMonth,
      growthPercent,
      monthlyXp,
      attendance: {
        thisMonth: thisMonthRate,
        lastMonth: lastMonthRate,
        improvement: attendanceImprovement,
      },
      assessments: {
        passedThisMonth,
        passedLastMonth,
        improvement: passedThisMonth - passedLastMonth,
      },
      badgeTimeline: badgeTimeline.map(b => ({
        badgeName: b.badge.name,
        category: b.badge.category,
        icon: b.badge.iconUrl,
        earnedAt: b.awardedAt,
        reason: b.reason || undefined,
      })),
      totalBadges: badgeTimeline.length,
    };
  }

  // ── Group Trophy ────────────────────────────────────────────────────────

  async getGroupTrophy(groupId: string, schoolIdentifier: string) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);

    const group = await this.prisma.group.findUnique({
      where: { id: groupId },
      include: {
        students: {
          where: { deletedAt: null },
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });
    if (!group) throw new NotFoundException('Group not found');

    const studentIds = group.students.map(s => s.id);
    if (!studentIds.length) return {
      groupId,
      groupName: group.name,
      levelName: undefined,
      levelNumber: undefined,
      totalStudents: 0,
      totalXp: 0,
      achievedMilestones: 0,
      totalMilestones: 0,
      allMilestonesComplete: false,
      milestones: [],
      students: [],
    };

    const startMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const [attendedThisMonth, badgeCounts, passedSubs, attCounts, groupXp] = await Promise.all([
      // Milestone 1: All students attended at least once this month
      this.prisma.attendanceRecord.groupBy({
        by: ['studentId'],
        where: {
          studentId: { in: studentIds },
          status: { in: ['present', 'late'] },
          attendanceSession: { scheduledDate: { gte: startMonth }, deletedAt: null },
        },
      }),
      // Milestone 2: All students have at least one badge
      this.prisma.studentBadge.groupBy({
        by: ['studentId'],
        where: { studentId: { in: studentIds } },
        _count: true,
      }),
      // Milestone 3: All students passed at least one assessment
      this.prisma.assessmentSubmission.groupBy({
        by: ['studentId'],
        where: { studentId: { in: studentIds }, status: 'submitted' },
      }),
      // Milestone 4: per-student attendance counts by status (all-time, every
      // status in the denominator; no session soft-delete filter, as before).
      this.prisma.attendanceRecord.groupBy({
        by: ['studentId', 'status'],
        where: { studentId: { in: studentIds } },
        _count: { _all: true },
      }),
      // Total XP earned by group
      this.prisma.xPTransaction.aggregate({
        where: { studentId: { in: studentIds } },
        _sum: { amount: true },
      }),
    ]);

    const attendedIds = new Set(attendedThisMonth.map(r => r.studentId));
    const allAttendedThisMonth = studentIds.every(id => attendedIds.has(id));

    const studentsWithBadges = new Set(badgeCounts.map(b => b.studentId));
    const allHaveBadge = studentIds.every(id => studentsWithBadges.has(id));

    const passedIds = new Set(passedSubs.map(s => s.studentId));
    const allPassedAssessment = studentIds.every(id => passedIds.has(id));

    // Milestone 4: Average attendance rate > 80%
    const attStats = new Map<string, { total: number; attended: number }>();
    for (const row of attCounts) {
      const stat = attStats.get(row.studentId) ?? { total: 0, attended: 0 };
      const n = row._count._all;
      stat.total += n;
      if (row.status === 'present' || row.status === 'late') stat.attended += n;
      attStats.set(row.studentId, stat);
    }
    const attByStudent = studentIds.map(id => {
      const stat = attStats.get(id);
      if (!stat || !stat.total) return 0;
      return stat.attended / stat.total * 100;
    });
    const avgAttendance = attByStudent.length
      ? Math.round(attByStudent.reduce((a, b) => a + b, 0) / attByStudent.length)
      : 0;
    const groupAttendanceGoalMet = avgAttendance >= GAMIFICATION_CONSTANTS.GROUP_ATTENDANCE_GOAL_PERCENT;

    const milestones = [
      {
        id: 'all_attended_this_month',
        title: 'Full House',
        titleAr: 'الفريق الكامل',
        description: 'Every student attended at least once this month',
        descriptionAr: 'كل طالب حضر مرة على الأقل هذا الشهر',
        icon: 'Users',
        achieved: allAttendedThisMonth,
        progress: Math.round((attendedIds.size / studentIds.length) * 100),
        current: attendedIds.size,
        target: studentIds.length,
      },
      {
        id: 'all_have_badge',
        title: 'Badge Brigade',
        titleAr: 'فرقة الشارات',
        description: 'Every student has earned at least one badge',
        descriptionAr: 'كل طالب حصل على شارة واحدة على الأقل',
        icon: 'Award',
        achieved: allHaveBadge,
        progress: Math.round(studentIds.filter(id => studentsWithBadges.has(id)).length / studentIds.length * 100),
        current: studentIds.filter(id => studentsWithBadges.has(id)).length,
        target: studentIds.length,
      },
      {
        id: 'all_passed_assessment',
        title: 'Assessment Champions',
        titleAr: 'أبطال التقييم',
        description: 'Every student has passed at least one assessment',
        descriptionAr: 'كل طالب اجتاز تقييماً واحداً على الأقل',
        icon: 'CheckCircle',
        achieved: allPassedAssessment,
        progress: Math.round(studentIds.filter(id => passedIds.has(id)).length / studentIds.length * 100),
        current: studentIds.filter(id => passedIds.has(id)).length,
        target: studentIds.length,
      },
      {
        id: 'group_attendance_80',
        title: 'Faithful Presence',
        titleAr: 'الحضور الأمين',
        description: 'Group average attendance reaches 80%',
        descriptionAr: 'معدل حضور المجموعة يصل إلى 80٪',
        icon: 'Heart',
        achieved: groupAttendanceGoalMet,
        progress: Math.min(100, avgAttendance),
        current: avgAttendance,
        target: 80,
        suffix: '%',
      },
    ];

    const achievedCount = milestones.filter(m => m.achieved).length;

    return {
      groupId,
      groupName: group.name,
      totalStudents: studentIds.length,
      totalXp: groupXp._sum.amount || 0,
      achievedMilestones: achievedCount,
      totalMilestones: milestones.length,
      allMilestonesComplete: achievedCount === milestones.length,
      milestones,
      students: group.students.map(s => ({
        id: s.id,
        name: `${s.firstName} ${s.lastName}`,
        attendedThisMonth: attendedIds.has(s.id),
        hasBadge: studentsWithBadges.has(s.id),
        passedAssessment: passedIds.has(s.id),
      })),
    };
  }

  // ── Liturgical Season Badges ────────────────────────────────────────────

  getLiturgicalSeasonInfo(): {
    season: string; seasonAr: string; start: Date; end: Date;
    badge: { name: string; nameAr: string; description: string; descriptionAr: string; icon: string; category: string }
  } | null {
    const now = new Date();
    const year = now.getFullYear();
    const m = now.getMonth() + 1; // 1-indexed
    const d = now.getDate();

    // Approximate Coptic season windows (Gregorian dates, approximate)
    const seasons = [
      {
        season: 'kiahk', seasonAr: 'كيهك',
        start: new Date(`${year}-11-10`), end: new Date(`${year}-12-08`), // ~29 days of Kiahk
        badge: { name: 'Kiahk Lantern', nameAr: 'فانوس كيهك', description: 'Earned during the 29 holy days of Kiahk', descriptionAr: 'تُكسب خلال 29 يوماً المقدسة من شهر كيهك', icon: 'Star', category: 'liturgy' },
      },
      {
        season: 'great_lent', seasonAr: 'الصوم الكبير',
        start: new Date(`${year}-03-02`), end: new Date(`${year}-04-19`),
        badge: { name: 'Fasting Lamp', nameAr: 'مصباح الصوم', description: 'Earned during the Great Lent', descriptionAr: 'تُكسب خلال الصوم الكبير المقدس', icon: 'Flame', category: 'liturgy' },
      },
      {
        season: 'holy_week', seasonAr: 'أسبوع الآلام',
        start: new Date(`${year}-04-13`), end: new Date(`${year}-04-19`),
        badge: { name: 'Holy Week Witness', nameAr: 'شاهد أسبوع الآلام', description: 'Earned during Holy Week', descriptionAr: 'تُكسب خلال أسبوع الآلام المجيد', icon: 'Cross', category: 'liturgy' },
      },
      {
        season: 'great_50', seasonAr: 'الخمسين المقدسة',
        start: new Date(`${year}-04-20`), end: new Date(`${year}-06-08`),
        badge: { name: 'Resurrection Crown', nameAr: 'إكليل القيامة', description: 'Earned during the Great 50 Days of the Resurrection', descriptionAr: 'تُكسب خلال أيام الخمسين المقدسة للقيامة', icon: 'Crown', category: 'liturgy' },
      },
      {
        season: 'apostles_fast', seasonAr: 'صوم الرسل',
        start: new Date(`${year}-06-12`), end: new Date(`${year}-07-11`),
        badge: { name: 'Apostles Scroll', nameAr: 'مخطوطة الرسل', description: 'Earned during the Fast of the Holy Apostles', descriptionAr: 'تُكسب خلال صوم الرسل الأطهار', icon: 'BookOpen', category: 'liturgy' },
      },
    ];

    for (const s of seasons) {
      if (now >= s.start && now <= s.end) return s;
    }
    return null;
  }

  async getSeasonalBadgeStatus(schoolIdentifier: string) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);
    const season = this.getLiturgicalSeasonInfo();

    if (!season) {
      return { activeSeason: null, badge: null, message: 'No active liturgical season badge at this time.' };
    }

    // Check if seasonal badge already exists for this school
    const existingBadge = await this.prisma.badge.findFirst({
      where: {
        schoolId,
        category: 'liturgy',
        name: season.badge.name,
        isActive: true,
      },
    });

    return {
      activeSeason: season.season,
      activeSeasonAr: season.seasonAr,
      startDate: season.start,
      endDate: season.end,
      daysRemaining: Math.ceil((season.end.getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24)),
      badge: {
        ...season.badge,
        schoolId,
        existingBadgeId: existingBadge?.id || null,
        alreadyCreated: !!existingBadge,
      },
    };
  }

  async createSeasonalBadge(schoolIdentifier: string) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);
    const season = this.getLiturgicalSeasonInfo();
    if (!season) throw new BadRequestException('No active liturgical season at this time');

    const existing = await this.prisma.badge.findFirst({
      where: { schoolId, name: season.badge.name, isActive: true },
    });
    if (existing) return existing;

    return this.prisma.badge.create({
      data: {
        schoolId,
        name: season.badge.name,
        nameAr: season.badge.nameAr,
        description: season.badge.description,
        descriptionAr: season.badge.descriptionAr,
        iconUrl: season.badge.icon,
        category: 'liturgy',
        xpReward: 50,
        isActive: true,
        isSecret: false,
        criteria: { rule: 'seasonal', season: season.season, endDate: season.end.toISOString() },
        metadata: { seasonal: true, season: season.season, endDate: season.end.toISOString() },
      },
    });
  }

  // ── Servant Recognition ──────────────────────────────────────────────────

  async deleteStudentXp(studentId: string, reason: string) {
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student) throw new NotFoundException('Student not found');

    const currentTotal = await this.prisma.xPTransaction.aggregate({
      where: { studentId },
      _sum: { amount: true },
      _count: true,
    });

    const deletedCount = currentTotal._count;
    const deletedXp = currentTotal._sum.amount || 0;

    await this.prisma.$transaction(async tx => {
      await tx.xPTransaction.deleteMany({ where: { studentId } });
      // Sync StudentProgress.totalXp to 0
      await tx.studentProgress.updateMany({
        where: { studentId },
        data: { totalXp: 0 },
      }).catch(() => {});
    });

    return {
      message: `All XP deleted for student ${student.firstName} ${student.lastName}`,
      studentId,
      deletedTransactions: deletedCount,
      deletedXp,
      reason,
    };
  }

  async amendStudentXp(studentId: string, amount: number, reason: string, amendedBy?: string) {
    return this.prisma.$transaction(async tx => {
      const student = await tx.student.findUnique({ where: { id: studentId } });
      if (!student) throw new NotFoundException('Student not found');

      await tx.$queryRawUnsafe('SELECT id FROM students WHERE id = $1 FOR UPDATE', studentId);

      const currentBalance = await tx.xPTransaction.aggregate({
        where: { studentId },
        _sum: { amount: true },
      });

      const oldBalance = currentBalance._sum.amount || 0;
      const newBalance = Math.max(0, oldBalance + amount);

      const transaction = await tx.xPTransaction.create({
        data: {
          studentId,
          amount,
          balanceAfter: newBalance,
          type: 'xp_amendment',
          description: reason,
          createdBy: amendedBy,
        },
      });

      // Sync StudentProgress.totalXp
      await tx.studentProgress.updateMany({
        where: { studentId },
        data: { totalXp: newBalance },
      }).catch(() => {});

      return {
        transactionId: transaction.id,
        studentId,
        previousBalance: oldBalance,
        amendment: amount,
        newBalance,
        reason,
      };
    });
  }

  // ── Per-transaction XP management (admin) ────────────────────────────────

  /**
   * A student's full XP history, newest first, with who awarded each entry and a flag on XP that
   * came from an assessment attempt which has since been archived or no longer exists (the
   * leftover of a duplicate record), so an admin can see what is worth correcting.
   */
  async getXpLedger(studentId: string, skip = 0, take = 50, actor?: { schoolId?: string; roles?: string[] }) {
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student || !this.canManageStudentXp(student, actor)) throw new NotFoundException('Student not found');

    const limit = Math.min(Math.max(Math.floor(take) || 50, 1), 200);
    const [agg, items] = await Promise.all([
      this.prisma.xPTransaction.aggregate({ where: { studentId }, _sum: { amount: true }, _count: true }),
      this.prisma.xPTransaction.findMany({
        where: { studentId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: Math.max(Math.floor(skip) || 0, 0),
        take: limit,
      }),
    ]);

    const submissionIds = Array.from(
      new Set(items.filter((i) => i.referenceType === 'submission' && i.referenceId).map((i) => i.referenceId as string)),
    );
    const submissions = submissionIds.length
      ? await this.prisma.assessmentSubmission.findMany({
          where: { id: { in: submissionIds } },
          select: { id: true, status: true },
        })
      : [];
    const statusBySubmission = new Map(submissions.map((x) => [x.id, x.status]));

    const creatorIds = Array.from(new Set(items.map((i) => i.createdBy).filter(Boolean))) as string[];
    const creators = creatorIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: creatorIds } }, select: { id: true, firstName: true, lastName: true } })
      : [];
    const creatorName = new Map(creators.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));

    const totalXp = agg._sum.amount || 0;
    return {
      studentId,
      firstName: student.firstName,
      lastName: student.lastName,
      totalXp,
      level: Math.floor(Math.max(totalXp, 0) / 100) + 1,
      total: agg._count,
      skip,
      take: limit,
      items: items.map((i) => {
        let flag: 'archived_attempt' | 'missing_attempt' | null = null;
        if (i.referenceType === 'submission' && i.referenceId) {
          const st = statusBySubmission.get(i.referenceId);
          if (st === undefined) flag = 'missing_attempt';
          else if (st === 'superseded') flag = 'archived_attempt';
        }
        return {
          id: i.id,
          amount: i.amount,
          balanceAfter: i.balanceAfter,
          type: i.type,
          description: i.description,
          referenceType: i.referenceType,
          referenceId: i.referenceId,
          createdAt: i.createdAt,
          createdByName: i.createdBy ? creatorName.get(i.createdBy) ?? null : null,
          flag,
        };
      }),
    };
  }

  /** Correct the size of one XP award. History is kept in the description and the audit log. */
  async amendXpTransaction(
    studentId: string,
    transactionId: string,
    amount: number,
    reason: string,
    actor?: { id?: string; schoolId?: string; roles?: string[] },
  ) {
    if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 10000) {
      throw new BadRequestException('Amount must be a non-zero whole number between -10000 and 10000');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const student = await tx.student.findUnique({ where: { id: studentId } });
      if (!student || !this.canManageStudentXp(student, actor)) throw new NotFoundException('Student not found');
      await tx.$queryRawUnsafe('SELECT id FROM students WHERE id = $1 FOR UPDATE', studentId);

      const existing = await tx.xPTransaction.findFirst({ where: { id: transactionId, studentId } });
      if (!existing) throw new NotFoundException('XP transaction not found');

      const total = await this.xpTotal(tx, studentId);
      const newTotal = total - existing.amount + amount;
      this.assertTotalNotLowered(total, newTotal);

      const before = { amount: existing.amount, type: existing.type, description: existing.description };
      const note = `[amended ${before.amount} → ${amount}: ${reason}]`;
      await tx.xPTransaction.update({
        where: { id: transactionId },
        data: { amount, description: before.description ? `${before.description} ${note}` : note },
      });
      const totalXp = await this.rebuildXpBalances(tx, studentId);
      return { student, existing: before, totalXp };
    });

    await this.audit.log({
      schoolId: result.student.schoolId,
      userId: actor?.id,
      action: 'xp.transaction.amend',
      entityType: 'xp_transaction',
      entityId: transactionId,
      oldValues: { amount: result.existing.amount },
      newValues: { amount },
      metadata: { studentId, reason, type: result.existing.type },
    }).catch(() => undefined);

    return {
      transactionId,
      previousAmount: result.existing.amount,
      newAmount: amount,
      totalXp: result.totalXp,
      level: Math.floor(Math.max(result.totalXp, 0) / 100) + 1,
    };
  }

  /**
   * Remove one XP award (for example one that duplicated another). Badges earned with that XP are
   * not revoked: that stays a separate, deliberate action.
   */
  async deleteXpTransaction(
    studentId: string,
    transactionId: string,
    reason: string,
    actor?: { id?: string; schoolId?: string; roles?: string[] },
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const student = await tx.student.findUnique({ where: { id: studentId } });
      if (!student || !this.canManageStudentXp(student, actor)) throw new NotFoundException('Student not found');
      await tx.$queryRawUnsafe('SELECT id FROM students WHERE id = $1 FOR UPDATE', studentId);

      const existing = await tx.xPTransaction.findFirst({ where: { id: transactionId, studentId } });
      if (!existing) throw new NotFoundException('XP transaction not found');

      const total = await this.xpTotal(tx, studentId);
      this.assertTotalNotLowered(total, total - existing.amount);

      await tx.xPTransaction.delete({ where: { id: transactionId } });
      const totalXp = await this.rebuildXpBalances(tx, studentId);
      return { student, existing, totalXp };
    });

    await this.audit.log({
      schoolId: result.student.schoolId,
      userId: actor?.id,
      action: 'xp.transaction.delete',
      entityType: 'xp_transaction',
      entityId: transactionId,
      oldValues: {
        amount: result.existing.amount,
        type: result.existing.type,
        description: result.existing.description,
        referenceType: result.existing.referenceType,
        referenceId: result.existing.referenceId,
      },
      metadata: { studentId, reason },
    }).catch(() => undefined);

    return {
      deleted: true,
      transactionId,
      removedAmount: result.existing.amount,
      totalXp: result.totalXp,
      level: Math.floor(Math.max(result.totalXp, 0) / 100) + 1,
    };
  }

  /** Same-school only, except for super admins. */
  private canManageStudentXp(student: { schoolId: string }, actor?: { schoolId?: string; roles?: string[] }): boolean {
    if (!actor?.schoolId || (actor.roles || []).includes('super_admin')) return true;
    return student.schoolId === actor.schoolId;
  }

  private async xpTotal(tx: any, studentId: string): Promise<number> {
    const agg = await tx.xPTransaction.aggregate({ where: { studentId }, _sum: { amount: true } });
    return agg._sum.amount || 0;
  }

  /** An edit may not push a student's XP below zero, but may always move it back toward zero. */
  private assertTotalNotLowered(total: number, newTotal: number) {
    if (newTotal < 0 && newTotal < total) {
      throw new BadRequestException(
        'This would take the student below zero XP. Reduce or remove a negative adjustment first.',
      );
    }
  }

  /**
   * balanceAfter is a running balance stored on every row, so changing or removing an earlier
   * entry makes every later one stale. Recompute them in order, and keep StudentProgress in step.
   */
  private async rebuildXpBalances(tx: any, studentId: string): Promise<number> {
    const rows = await tx.xPTransaction.findMany({
      where: { studentId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, amount: true, balanceAfter: true },
    });
    let running = 0;
    for (const r of rows) {
      running += r.amount;
      if (r.balanceAfter !== running) {
        await tx.xPTransaction.update({ where: { id: r.id }, data: { balanceAfter: running } });
      }
    }
    await tx.studentProgress.updateMany({ where: { studentId }, data: { totalXp: running } }).catch(() => {});
    return running;
  }

  async getStudentXpInfo(studentId: string) {
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student) throw new NotFoundException('Student not found');

    const xpResult = await this.prisma.xPTransaction.aggregate({
      where: { studentId },
      _sum: { amount: true },
      _count: true,
    });

    const recentTransactions = await this.prisma.xPTransaction.findMany({
      where: { studentId },
      orderBy: { createdAt: 'desc' },
      take: GAMIFICATION_CONSTANTS.RECENT_TRANSACTIONS_LIMIT,
      select: { id: true, amount: true, type: true, description: true, createdAt: true, balanceAfter: true },
    });

    const totalXp = xpResult._sum.amount || 0;
    const level = Math.floor(totalXp / 100) + 1;

    return {
      studentId,
      firstName: student.firstName,
      lastName: student.lastName,
      totalXp,
      level,
      transactionCount: xpResult._count,
      recentTransactions,
    };
  }

  // ── Reset Gamification Data ────────────────────────────────────────────

  async resetStudentGamification(studentId: string, reason: string) {
    const student = await this.prisma.student.findUnique({ where: { id: studentId } });
    if (!student) throw new NotFoundException('Student not found');

    return this.prisma.$transaction(async tx => {
      const xpCount = await tx.xPTransaction.count({ where: { studentId } });
      const badgeCount = await tx.studentBadge.count({ where: { studentId } });

      await Promise.all([
        tx.xPTransaction.deleteMany({ where: { studentId } }),
        tx.studentBadge.deleteMany({ where: { studentId } }),
        tx.studentProgress.updateMany({
          where: { studentId },
          data: { totalXp: 0, currentLevel: 1 },
        }).catch(() => {}),
      ]);

      return {
        message: `Gamification reset for student ${student.firstName} ${student.lastName}`,
        studentId,
        deletedTransactions: xpCount,
        deletedBadges: badgeCount,
        reason,
      };
    });
  }

  async resetGroupGamification(groupId: string, reason: string) {
    const students = await this.prisma.student.findMany({
      where: { groupId, deletedAt: null },
      select: { id: true, firstName: true, lastName: true },
    });

    if (students.length === 0) throw new NotFoundException('No students found in this group');

    const studentIds = students.map(s => s.id);

    return this.prisma.$transaction(async tx => {
      const xpCount = await tx.xPTransaction.count({
        where: { studentId: { in: studentIds } },
      });
      const badgeCount = await tx.studentBadge.count({
        where: { studentId: { in: studentIds } },
      });

      await Promise.all([
        tx.xPTransaction.deleteMany({
          where: { studentId: { in: studentIds } },
        }),
        tx.studentBadge.deleteMany({
          where: { studentId: { in: studentIds } },
        }),
        tx.studentProgress.updateMany({
          where: { studentId: { in: studentIds } },
          data: { totalXp: 0, currentLevel: 1 },
        }).catch(() => {}),
      ]);

      return {
        message: `Gamification reset for ${students.length} students in group`,
        groupId,
        affectedStudents: students.length,
        deletedTransactions: xpCount,
        deletedBadges: badgeCount,
        reason,
      };
    });
  }

  async resetSchoolGamification(schoolIdentifier: string, reason: string) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);
    const students = await this.prisma.student.findMany({
      where: { schoolId, deletedAt: null },
      select: { id: true },
    });

    if (students.length === 0) throw new NotFoundException('No students found in this school');

    const studentIds = students.map(s => s.id);

    return this.prisma.$transaction(async tx => {
      const xpCount = await tx.xPTransaction.count({
        where: { studentId: { in: studentIds } },
      });
      const badgeCount = await tx.studentBadge.count({
        where: { studentId: { in: studentIds } },
      });

      await Promise.all([
        tx.xPTransaction.deleteMany({
          where: { studentId: { in: studentIds } },
        }),
        tx.studentBadge.deleteMany({
          where: { studentId: { in: studentIds } },
        }),
        tx.studentProgress.updateMany({
          where: { studentId: { in: studentIds } },
          data: { totalXp: 0, currentLevel: 1 },
        }).catch(() => {}),
      ]);

      return {
        message: `Gamification reset for all students in school`,
        schoolId,
        affectedStudents: students.length,
        deletedTransactions: xpCount,
        deletedBadges: badgeCount,
        reason,
      };
    });
  }

  async getServantMilestones(userId: string, schoolIdentifier: string) {
    const schoolId = await this.schoolResolver.resolve(schoolIdentifier);

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, firstName: true, lastName: true, createdAt: true },
    });
    if (!user) throw new NotFoundException('User not found');

    // Sessions taught: attendance sessions where this servant was involved
    const sessionsTaught = await this.prisma.attendanceSession.count({
      where: { schoolId, deletedAt: null },
    });

    // Students assessed: unique students who attended sessions run by this servant
    const servedSessions = await this.prisma.attendanceSession.findMany({
      where: { schoolId, servantId: userId, deletedAt: null },
      select: { id: true },
    });
    const servedSessionIds = servedSessions.map(s => s.id);
    const studentsAssessedRaw = await this.prisma.attendanceRecord.groupBy({
      by: ['studentId'],
      where: { attendanceSessionId: { in: servedSessionIds } },
    });
    const studentsAssessed = studentsAssessedRaw;

    // Years active: from account creation
    const yearsActive = Math.floor(
      (new Date().getTime() - user.createdAt.getTime()) / (1000 * 60 * 60 * 24 * 365)
    );

    // Lessons planned
    const lessonsPlanned = await this.prisma.lesson.count({
      where: { schoolId },
    });

    const milestones = [
      {
        id: 'sessions_10',    threshold: 10,   current: sessionsTaught,    unit: 'sessions',    label: '10 Sessions Taught',    labelAr: '10 جلسات تعليم',   achieved: sessionsTaught >= 10,
      },
      {
        id: 'sessions_50',    threshold: 50,   current: sessionsTaught,    unit: 'sessions',    label: '50 Sessions Taught',    labelAr: '50 جلسة تعليم',    achieved: sessionsTaught >= 50,
      },
      {
        id: 'sessions_100',   threshold: 100,  current: sessionsTaught,    unit: 'sessions',    label: '100 Sessions Taught',   labelAr: '100 جلسة تعليم',   achieved: sessionsTaught >= 100,
      },
      {
        id: 'sessions_500',   threshold: 500,  current: sessionsTaught,    unit: 'sessions',    label: '500 Sessions Taught',   labelAr: '500 جلسة تعليم',   achieved: sessionsTaught >= 500,
      },
      {
        id: 'students_10',    threshold: 10,   current: studentsAssessed.length, unit: 'students', label: '10 Students Assessed', labelAr: '10 طلاب تم تقييمهم', achieved: studentsAssessed.length >= 10,
      },
      {
        id: 'students_50',    threshold: 50,   current: studentsAssessed.length, unit: 'students', label: '50 Students Assessed', labelAr: '50 طالب تم تقييمهم', achieved: studentsAssessed.length >= 50,
      },
      {
        id: 'students_100',   threshold: 100,  current: studentsAssessed.length, unit: 'students', label: '100 Students Assessed', labelAr: '100 طالب تم تقييمهم', achieved: studentsAssessed.length >= 100,
      },
      {
        id: 'years_1',        threshold: 1,    current: yearsActive,        unit: 'years',       label: '1 Year of Service',     labelAr: 'سنة خدمة',         achieved: yearsActive >= 1,
      },
      {
        id: 'years_3',        threshold: 3,    current: yearsActive,        unit: 'years',       label: '3 Years of Service',    labelAr: '3 سنوات خدمة',     achieved: yearsActive >= 3,
      },
      {
        id: 'years_5',        threshold: 5,    current: yearsActive,        unit: 'years',       label: '5 Years of Service',    labelAr: '5 سنوات خدمة',     achieved: yearsActive >= 5,
      },
      {
        id: 'lessons_20',     threshold: 20,   current: lessonsPlanned,     unit: 'lessons',     label: '20 Lessons Planned',    labelAr: '20 درس مخطط',       achieved: lessonsPlanned >= 20,
      },
    ];

    const achievedMilestones = milestones.filter(m => m.achieved);

    return {
      servant: {
        id: user.id,
        name: `${user.firstName} ${user.lastName}`,
        yearsActive,
      },
      stats: {
        sessionsTaught,
        studentsAssessed: studentsAssessed.length,
        lessonsPlanned,
        yearsActive,
      },
      milestones,
      achievedCount: achievedMilestones.length,
      latestAchieved: achievedMilestones[achievedMilestones.length - 1] || null,
    };
  }
}
