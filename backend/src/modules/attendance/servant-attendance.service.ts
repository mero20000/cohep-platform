import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CLASS_SESSION_FILTER } from './attendance-metrics';
import { ServantRecordInputDto } from './dto/mark-attendance.dto';
import {
  RECORDABLE_ROLE_NAMES,
  SERVANT_ABSENCE_THRESHOLD,
  SERVANT_ROLE_NAMES,
  ServantStatus,
  computeServantStats,
  isExpectedServant,
  missedClassesPhraseAr,
  resolveAssignmentGroupIds,
} from './servant-attendance.util';

export interface RosterEntry {
  servantId: string;
  firstName: string;
  lastName: string;
  firstNameAr: string | null;
  lastNameAr: string | null;
  status: ServantStatus | 'unmarked';
  note: string | null;
  autoMarked: boolean;
  expected: boolean;
}

export interface RosterSession {
  id: string;
  schoolId: string;
  groupId: string | null;
  levelId: string | null;
  gradeId: string | null;
  servantId: string;
}

/** A leader or priest is told about a given servant at most once in this window. */
const ABSENCE_NOTIFY_WINDOW_MS = 7 * 24 * 3600 * 1000;

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

const USER_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  firstNameAr: true,
  lastNameAr: true,
  metadata: true,
} as const;

@Injectable()
export class ServantAttendanceService {
  private readonly logger = new Logger(ServantAttendanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * The servants shown on a session's Mark screen: everyone expected on it
   * (see isExpectedServant), plus the session owner and anyone already holding
   * a record (e.g. added ad hoc), each with their status or 'unmarked'.
   */
  async getRoster(session: RosterSession): Promise<RosterEntry[]> {
    const [owner, records, candidates] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: session.servantId }, select: { metadata: true } }),
      this.prisma.servantAttendanceRecord.findMany({ where: { attendanceSessionId: session.id } }),
      this.prisma.user.findMany({
        where: {
          schoolId: session.schoolId,
          isActive: true,
          deletedAt: null,
          userRoles: { some: { role: { name: { in: [...SERVANT_ROLE_NAMES] } } } },
        },
        select: USER_SELECT,
      }),
    ]);
    const ownerTeachingGender = ((owner?.metadata as any) ?? {}).teachingGender as string | undefined;
    const recordByServant = new Map(records.map((r) => [r.servantId, r]));

    // Servants often share the same group/grade, so resolve each assignment once.
    const groupIdCache = new Map<string, Promise<string[]>>();
    const groupIdsFor = (meta: any) => {
      const key = `${meta?.groupId ?? ''}|${meta?.gradeId ?? ''}`;
      let hit = groupIdCache.get(key);
      if (!hit) {
        hit = resolveAssignmentGroupIds(this.prisma, meta, session.schoolId);
        groupIdCache.set(key, hit);
      }
      return hit;
    };

    const entries = new Map<string, RosterEntry>();
    const entryFor = (user: any, expected: boolean): RosterEntry => {
      const rec = recordByServant.get(user.id);
      return {
        servantId: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        firstNameAr: user.firstNameAr ?? null,
        lastNameAr: user.lastNameAr ?? null,
        status: (rec?.status as ServantStatus | undefined) ?? 'unmarked',
        note: rec?.note ?? null,
        autoMarked: rec?.autoMarked ?? false,
        expected,
      };
    };

    for (const user of candidates) {
      const meta = (user.metadata as any) ?? {};
      const expected =
        !!session.groupId &&
        isExpectedServant(
          { groupIds: await groupIdsFor(meta), levelId: meta.levelId, gradeId: meta.gradeId, teachingGender: meta.teachingGender },
          { groupId: session.groupId, levelId: session.levelId, gradeId: session.gradeId, ownerTeachingGender },
        );
      // Candidates who do not match this session are not listed. The owner and
      // anyone already holding a record still appear below, as not expected.
      if (expected) entries.set(user.id, entryFor(user, true));
    }

    // The owner and record holders who are not expected (priest added ad hoc,
    // deactivated since, different group, ...) still appear, as not expected.
    const extraIds = [session.servantId, ...recordByServant.keys()].filter((id) => !entries.has(id));
    if (extraIds.length > 0) {
      const extras = await this.prisma.user.findMany({
        // Only users buildUpserts would accept: same school, not deleted, servant/priest role.
        where: {
          id: { in: [...new Set(extraIds)] },
          schoolId: session.schoolId,
          deletedAt: null,
          userRoles: { some: { role: { name: { in: [...RECORDABLE_ROLE_NAMES] } } } },
        },
        select: USER_SELECT,
      });
      for (const user of extras) entries.set(user.id, entryFor(user, false));
    }

    return [...entries.values()].sort((a, b) => a.firstName.localeCompare(b.firstName) || a.lastName.localeCompare(b.lastName));
  }

  /**
   * Validate every servant id (same school, servant or priest role) and build
   * the upserts. Nothing is written here: the caller adds the returned
   * operations to its own $transaction so one Save stays atomic.
   */
  async buildUpserts(
    session: { id: string; schoolId: string },
    records: ServantRecordInputDto[],
    recordedBy: string,
  ): Promise<Prisma.PrismaPromise<unknown>[]> {
    if (!records || records.length === 0) return [];

    const ids = [...new Set(records.map((r) => r.servantId))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, schoolId: true, userRoles: { select: { role: { select: { name: true } } } } },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    const recordable: readonly string[] = RECORDABLE_ROLE_NAMES;
    const isValid = (id: string) => {
      const user = byId.get(id);
      const roleNames = (user?.userRoles ?? []).map((ur: any) => ur.role?.name);
      return !!user && user.schoolId === session.schoolId && roleNames.some((n: string) => recordable.includes(n));
    };

    const marks = records.filter((r) => r.status !== 'unmarked');
    for (const id of new Set(marks.map((r) => r.servantId))) {
      if (!isValid(id)) throw new BadRequestException(`Invalid servant: ${id}`);
    }
    const removeIds = [...new Set(records.filter((r) => r.status === 'unmarked').map((r) => r.servantId))].filter(isValid);

    const now = new Date();
    const ops: Prisma.PrismaPromise<unknown>[] = [];
    if (removeIds.length > 0) {
      ops.push(
        this.prisma.servantAttendanceRecord.deleteMany({
          where: { attendanceSessionId: session.id, servantId: { in: removeIds } },
        }),
      );
    }
    for (const r of marks) {
      const status = r.status as ServantStatus;
      ops.push(
        this.prisma.servantAttendanceRecord.upsert({
          where: { attendanceSessionId_servantId: { attendanceSessionId: session.id, servantId: r.servantId } },
          create: {
            attendanceSessionId: session.id,
            servantId: r.servantId,
            status,
            note: r.note ?? null,
            autoMarked: false,
            recordedBy,
            recordedAt: now,
          },
          // undefined note leaves an existing note untouched; null clears it.
          update: { status, ...(r.note !== undefined && { note: r.note }), autoMarked: false, recordedBy, recordedAt: now },
        }),
      );
    }
    return ops;
  }

  /**
   * Builds (does not run) the insert that records every servant expected on a
   * class session and still unmarked as absent (autoMarked). Expected is
   * evaluated now, via getRoster. `explicitServantIds` are servants marked in
   * the same request: they are saved by the caller's own upserts, so they are
   * never auto-absented here.
   *
   * Insert-only on purpose: createMany with skipDuplicates never updates a row
   * that already exists, so a servant marked by hand (or edited from auto-absent
   * to present after Re-open) is never overwritten, and running this again is a
   * no-op. Because skipDuplicates hides which rows were really inserted, the
   * returned ids are the candidates read from the roster just before; they only
   * differ from the inserted set if another save lands in that tiny window.
   *
   * `unmarkedServantIds` are servants this same request un-marks (buildUpserts
   * deletes their record earlier in the same transaction). The roster read here
   * still shows their old status, so they are treated as unmarked and an
   * expected one is recorded absent again. They must NOT be in
   * `explicitServantIds`. Order in the transaction: deletes, upserts, then this insert.
   *
   * The caller runs `ops` (alone or inside its own $transaction) and then calls
   * logAutoAbsent once the write has committed.
   */
  async buildFinalizeOps(
    session: RosterSession,
    explicitServantIds: string[],
    actorId: string,
    unmarkedServantIds: string[] = [],
  ): Promise<{ ops: Prisma.PrismaPromise<unknown>[]; autoAbsentIds: string[] }> {
    const explicit = new Set(explicitServantIds);
    const unmarkedNow = new Set(unmarkedServantIds);
    const roster = await this.getRoster(session);
    const autoAbsentIds = roster
      .filter((r) => r.expected && (r.status === 'unmarked' || unmarkedNow.has(r.servantId)) && !explicit.has(r.servantId))
      .map((r) => r.servantId);
    if (autoAbsentIds.length === 0) return { ops: [], autoAbsentIds: [] };

    const now = new Date();
    const op = this.prisma.servantAttendanceRecord.createMany({
      data: autoAbsentIds.map((servantId) => ({
        attendanceSessionId: session.id,
        servantId,
        status: 'absent',
        note: null,
        autoMarked: true,
        recordedBy: actorId,
        recordedAt: now,
      })),
      skipDuplicates: true,
    });
    return { ops: [op], autoAbsentIds };
  }

  /** Audit entry for servants the system recorded absent on Finalize (call only when there are some). */
  async logAutoAbsent(session: { id: string; schoolId: string }, autoAbsentIds: string[], actorId: string): Promise<void> {
    await this.audit.log({
      schoolId: session.schoolId,
      userId: actorId,
      action: 'AUTO_ABSENT',
      entityType: 'servant_attendance',
      entityId: session.id,
      newValues: { servantIds: autoAbsentIds, count: autoAbsentIds.length, status: 'absent', autoMarked: true },
    });
  }

  /**
   * Standalone variant of the auto-absent step (builds and runs it, then audits).
   * Deliberately NOT called from the plain status update (PUT sessions/:id,
   * status 'completed'): that path has no servant UI, so nobody would see who
   * gets recorded absent. Only the Mark screen's Save & Finalize auto-absents,
   * inside AttendanceService.finalizeSession's own transaction (buildFinalizeOps),
   * and only when the client sent servantRecords.
   */
  async finalizeServants(sessionId: string, actorId: string): Promise<{ autoAbsentIds: string[] }> {
    const session = await this.prisma.attendanceSession.findUnique({
      where: { id: sessionId },
      select: { id: true, schoolId: true, groupId: true, levelId: true, gradeId: true, servantId: true, type: true },
    });
    // Servant attendance only exists for class sessions (liturgy and events have no roster).
    if (!session || (session.type ?? 'class') !== 'class') return { autoAbsentIds: [] };

    const { ops, autoAbsentIds } = await this.buildFinalizeOps(session, [], actorId);
    await Promise.all(ops);
    if (autoAbsentIds.length > 0) await this.logAutoAbsent(session, autoAbsentIds, actorId);
    return { autoAbsentIds };
  }

  /**
   * After a class session is finalized: for each servant recorded absent on it
   * (manually or auto-marked) whose missed streak, over completed non-deleted
   * class sessions, has reached SERVANT_ABSENCE_THRESHOLD, tell their group
   * leaders, level leaders and the school's priests. Recipients come from the
   * servant's own assignment (not the session's), so a substitute added with
   * "+ Add" still reaches their real leaders. A recipient already told about
   * this servant in the last 7 days is skipped. Best effort: never throws.
   */
  async notifyAbsences(sessionId: string): Promise<void> {
    try {
      const session = await this.prisma.attendanceSession.findUnique({
        where: { id: sessionId },
        select: { id: true, schoolId: true, type: true },
      });
      if (!session || (session.type ?? 'class') !== 'class') return;

      const absentHere = await this.prisma.servantAttendanceRecord.findMany({
        where: { attendanceSessionId: sessionId, status: 'absent' },
        select: { servantId: true },
      });
      const servantIds = [...new Set(absentHere.map((r) => r.servantId))];
      if (servantIds.length === 0) return;

      const [history, servants] = await Promise.all([
        this.prisma.servantAttendanceRecord.findMany({
          where: {
            servantId: { in: servantIds },
            attendanceSession: { schoolId: session.schoolId, status: 'completed', deletedAt: null, AND: [CLASS_SESSION_FILTER] },
          },
          select: { servantId: true, status: true, attendanceSession: { select: { scheduledDate: true } } },
        }),
        this.prisma.user.findMany({ where: { id: { in: servantIds }, schoolId: session.schoolId }, select: USER_SELECT }),
      ]);
      const servantById = new Map(servants.map((sv) => [sv.id, sv]));

      const now = new Date();
      let candidates: any[] | null = null;
      for (const servantId of servantIds) {
        try {
          const servant = servantById.get(servantId);
          if (!servant) continue;
          const stats = computeServantStats(
            history
              .filter((r) => r.servantId === servantId)
              .map((r) => ({ status: r.status as ServantStatus, sessionDate: r.attendanceSession.scheduledDate })),
            now,
          );
          if (stats.missedStreak < SERVANT_ABSENCE_THRESHOLD) continue;

          candidates ??= await this.findAbsenceRecipientCandidates(session.schoolId);
          await this.notifyAbsenceRecipients(session, servant, stats.missedStreak, candidates, now);
        } catch (e) {
          // One servant failing must not stop the others.
          this.logger.warn(`Absence notification for servant ${servantId} failed: ${errorMessage(e)}`);
        }
      }
    } catch (e) {
      // Notifications are best effort and must never affect a finalize.
      this.logger.warn(`Servant absence notifications for session ${sessionId} failed: ${errorMessage(e)}`);
    }
  }

  private findAbsenceRecipientCandidates(schoolId: string) {
    return this.prisma.user.findMany({
      where: {
        schoolId,
        isActive: true,
        deletedAt: null,
        userRoles: { some: { role: { name: { in: ['group_leader', 'level_leader', 'priest'] } } } },
      },
      select: { ...USER_SELECT, userRoles: { select: { role: { select: { name: true } } } } },
    });
  }

  private async notifyAbsenceRecipients(
    session: { id: string; schoolId: string },
    servant: any,
    streak: number,
    candidates: any[],
    now: Date,
  ): Promise<void> {
    const meta = servant.metadata ?? {};
    const servantGroupIds = new Set(await resolveAssignmentGroupIds(this.prisma, meta, session.schoolId));

    const recipientIds: string[] = [];
    for (const user of candidates) {
      if (user.id === servant.id) continue;
      const roles = new Set<string>((user.userRoles ?? []).map((ur: any) => ur.role?.name));
      const userMeta = user.metadata ?? {};
      let match = roles.has('priest');
      if (!match && roles.has('level_leader')) match = !!meta.levelId && userMeta.levelId === meta.levelId;
      if (!match && roles.has('group_leader') && servantGroupIds.size > 0) {
        const leaderGroupIds = await resolveAssignmentGroupIds(this.prisma, userMeta, session.schoolId);
        match = leaderGroupIds.some((g) => servantGroupIds.has(g));
      }
      if (match) recipientIds.push(user.id);
    }
    if (recipientIds.length === 0) return;

    const recentlyNotified = await this.prisma.notification.findMany({
      where: {
        schoolId: session.schoolId,
        userId: { in: recipientIds },
        type: 'servant_absence',
        referenceType: 'servant',
        referenceId: { startsWith: `${servant.id}:` },
        createdAt: { gte: new Date(now.getTime() - ABSENCE_NOTIFY_WINDOW_MS) },
      },
      select: { userId: true },
    });
    const skip = new Set(recentlyNotified.map((n) => n.userId));

    const name = `${servant.firstName} ${servant.lastName}`;
    const nameAr = servant.firstNameAr && servant.lastNameAr ? `${servant.firstNameAr} ${servant.lastNameAr}` : name;
    for (const userId of recipientIds) {
      if (skip.has(userId)) continue;
      try {
        await this.notifications.createNotification({
          schoolId: session.schoolId,
          userId,
          type: 'servant_absence',
          title: 'Servant missing from class',
          titleAr: 'خادم غائب عن الفصل',
          body: `${name} has missed the last ${streak} classes.`,
          bodyAr: `${nameAr} لم يحضر ${missedClassesPhraseAr(streak)}.`,
          linkPath: '/dashboard/attendance/insights?tab=servants',
          referenceType: 'servant',
          referenceId: `${servant.id}:${session.id}`,
        });
      } catch (e) {
        // e.g. the same session notified twice (unique constraint); keep going.
        this.logger.warn(`Absence notification to ${userId} about servant ${servant.id} failed: ${errorMessage(e)}`);
      }
    }
  }
}
