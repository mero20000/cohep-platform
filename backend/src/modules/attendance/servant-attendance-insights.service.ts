import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CLASS_SESSION_FILTER } from './attendance-metrics';
import {
  RECORDABLE_ROLE_NAMES,
  SERVANT_ROLE_NAMES,
  ServantStats,
  ServantStatus,
  computeServantStats,
  needsCheckIn,
  resolveAssignmentGroupIds,
} from './servant-attendance.util';

export type AuthUser = { id: string; roles: string[]; schoolId?: string };

export type ViewerScope =
  | { kind: 'school' }
  | { kind: 'group'; groupIds: string[] }
  | { kind: 'level'; levelId: string }
  | { kind: 'self' };

export interface ServantSummaryRow {
  servantId: string;
  name: string;
  nameAr: string | null;
  groupId: string | null;
  groupName: string | null;
  groupNameAr: string | null;
  levelId: string | null;
  levelName: string | null;
  levelNameAr: string | null;
  stats: ServantStats;
  needsCheckIn: boolean;
  lastFollowUpAt: string | null;
}

/** GET servants/summary payload: `viewer.canFollowUp` says whether to show the Contacted button. */
export interface ServantSummary {
  viewer: { canFollowUp: boolean };
  servants: ServantSummaryRow[];
}

export interface ServantHistory {
  servant: { id: string; name: string; nameAr: string | null };
  stats: ServantStats;
  records: Array<{
    sessionId: string;
    date: string;
    groupName: string | null;
    status: ServantStatus;
    autoMarked: boolean;
    note: string | null;
  }>;
  followUps: Array<{ id: string; contactedAt: string; contactedByName: string; note: string | null }>;
}

/** Roles that see every servant in the school. */
const SCHOOL_SCOPE_ROLES = ['priest', 'principal', 'admin', 'super_admin'];
/** Roles that may log a follow-up anywhere in the school (principal is view-only). */
const FOLLOW_UP_SCHOOL_ROLES = ['priest', 'admin', 'super_admin'];
const LEADER_ROLES = ['group_leader', 'level_leader'];

/**
 * The single rule for "may this user log follow-ups at all": priests, admins,
 * super admins and group/level leaders. Principals (view-only) and plain
 * servants may not. addFollowUp enforces it and getSummary reports it, so the
 * two cannot drift. (Which servants a leader may log for is a separate scope check.)
 */
export const canLogFollowUps = (roles: string[] | undefined): boolean =>
  (roles ?? []).some((r) => FOLLOW_UP_SCHOOL_ROLES.includes(r) || LEADER_ROLES.includes(r));

const ROSTER_SEARCH_MIN_CHARS = 2;
const ROSTER_SEARCH_LIMIT = 20;
const ROSTER_SEARCH_MAX_CHARS = 100;
const HISTORY_RECORD_LIMIT = 100;
const HISTORY_FOLLOW_UP_LIMIT = 50;

const USER_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  firstNameAr: true,
  lastNameAr: true,
  metadata: true,
} as const;

const displayName = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`;
const displayNameAr = (u: { firstNameAr?: string | null; lastNameAr?: string | null }) =>
  u.firstNameAr && u.lastNameAr ? `${u.firstNameAr} ${u.lastNameAr}` : null;

/** Class sessions that count towards servant attendance: completed, not deleted, class type. */
const countedSessions = (schoolId: string) => ({
  schoolId,
  status: 'completed',
  deletedAt: null,
  AND: [CLASS_SESSION_FILTER],
});

interface ViewerContext {
  schoolId: string;
  scope: ViewerScope;
  /** Resolves (and memoizes) the assignment group ids for a user's metadata. */
  groupIdsFor: (meta: any) => Promise<string[]>;
}

/**
 * Servant attendance insights: who needs a check-in, per-servant history,
 * follow-up logging and the "+ Add" roster search. Everything here is scoped
 * by the viewer's role (see resolveViewerScope) and by their school.
 */
@Injectable()
export class ServantAttendanceInsightsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The widest scope any of the user's roles grants: school > group > level > self. */
  async resolveViewerScope(user: AuthUser): Promise<ViewerScope> {
    return (await this.buildContext(user, user.roles)).scope;
  }

  async getSummary(user: AuthUser, query: { groupId?: string; levelId?: string }): Promise<ServantSummary> {
    const viewer = { canFollowUp: canLogFollowUps(user.roles) };
    return { viewer, servants: await this.getSummaryRows(user, query) };
  }

  private async getSummaryRows(user: AuthUser, query: { groupId?: string; levelId?: string }): Promise<ServantSummaryRow[]> {
    const { schoolId, scope, groupIdsFor } = await this.buildContext(user, user.roles);
    const isSelf = scope.kind === 'self';

    const candidates = await this.prisma.user.findMany({
      where: {
        schoolId,
        isActive: true,
        deletedAt: null,
        userRoles: { some: { role: { name: { in: [...SERVANT_ROLE_NAMES] } } } },
        ...(isSelf && { id: user.id }),
      },
      select: USER_SELECT,
    });

    const inScope: Array<{ user: (typeof candidates)[number]; groupIds: string[]; levelId: string | null }> = [];
    for (const candidate of candidates) {
      const meta = (candidate.metadata as any) ?? {};
      const groupIds = await groupIdsFor(meta);
      const levelId: string | null = meta.levelId ?? null;
      if (scope.kind === 'group' && !groupIds.some((g) => scope.groupIds.includes(g))) continue;
      if (scope.kind === 'level' && levelId !== scope.levelId) continue;
      if (query.groupId && !groupIds.includes(query.groupId)) continue;
      if (query.levelId && levelId !== query.levelId) continue;
      inScope.push({ user: candidate, groupIds, levelId });
    }
    if (inScope.length === 0) return [];

    const servantIds = inScope.map((s) => s.user.id);
    // A servant never sees the follow-ups about themselves, so skip that query entirely.
    const [records, contacts] = await Promise.all([
      this.prisma.servantAttendanceRecord.findMany({
        where: { servantId: { in: servantIds }, attendanceSession: countedSessions(schoolId) },
        select: { servantId: true, status: true, attendanceSession: { select: { scheduledDate: true } } },
      }),
      isSelf
        ? Promise.resolve([] as Array<{ servantId: string; _max: { contactedAt: Date | null } }>)
        : (this.prisma.servantContactLog.groupBy({
            by: ['servantId'],
            where: { schoolId, servantId: { in: servantIds } },
            _max: { contactedAt: true },
          }) as unknown as Promise<Array<{ servantId: string; _max: { contactedAt: Date | null } }>>),
    ]);

    const recordsByServant = new Map<string, Array<{ status: ServantStatus; sessionDate: Date }>>();
    for (const r of records) {
      const list = recordsByServant.get(r.servantId) ?? [];
      list.push({ status: r.status as ServantStatus, sessionDate: r.attendanceSession.scheduledDate });
      recordsByServant.set(r.servantId, list);
    }
    const lastContactByServant = new Map<string, Date>();
    for (const c of contacts) if (c._max.contactedAt) lastContactByServant.set(c.servantId, c._max.contactedAt);

    // The group a row shows: the filtered group, else one inside the viewer's scope, else the first.
    const pickGroupId = (groupIds: string[]) =>
      (query.groupId && groupIds.includes(query.groupId) ? query.groupId : undefined) ??
      (scope.kind === 'group' ? groupIds.find((g) => scope.groupIds.includes(g)) : undefined) ??
      groupIds[0] ??
      null;
    const picked = inScope.map((s) => ({ ...s, groupId: pickGroupId(s.groupIds) }));

    const [groupNames, levelNames] = await Promise.all([
      this.namesById('group', picked.map((s) => s.groupId)),
      this.namesById('level', picked.map((s) => s.levelId)),
    ]);

    const now = new Date();
    const rows = picked.map((s): ServantSummaryRow => {
      const stats = computeServantStats(recordsByServant.get(s.user.id) ?? [], now);
      // Nobody sees check-in state about themselves, whatever their scope.
      const isViewer = s.user.id === user.id;
      const lastFollowUp = isSelf || isViewer ? null : lastContactByServant.get(s.user.id) ?? null;
      return {
        servantId: s.user.id,
        name: displayName(s.user),
        nameAr: displayNameAr(s.user),
        groupId: s.groupId,
        groupName: s.groupId ? groupNames.get(s.groupId)?.name ?? null : null,
        groupNameAr: s.groupId ? groupNames.get(s.groupId)?.nameAr ?? null : null,
        levelId: s.levelId,
        levelName: s.levelId ? levelNames.get(s.levelId)?.name ?? null : null,
        levelNameAr: s.levelId ? levelNames.get(s.levelId)?.nameAr ?? null : null,
        stats,
        // The check-in list is for leaders; nobody sees a flag about themselves.
        needsCheckIn: isSelf || isViewer ? false : needsCheckIn(stats, lastFollowUp, now),
        lastFollowUpAt: lastFollowUp ? lastFollowUp.toISOString() : null,
      };
    });

    return rows.sort(
      (a, b) =>
        Number(b.needsCheckIn) - Number(a.needsCheckIn) ||
        b.stats.missedStreak - a.stats.missedStreak ||
        a.name.localeCompare(b.name),
    );
  }

  async getHistory(user: AuthUser, servantId: string): Promise<ServantHistory> {
    const ctx = await this.buildContext(user, user.roles);
    const target = await this.loadTarget(ctx, user, servantId);

    const [records, followUps] = await Promise.all([
      this.prisma.servantAttendanceRecord.findMany({
        where: { servantId, attendanceSession: countedSessions(ctx.schoolId) },
        select: {
          attendanceSessionId: true,
          status: true,
          note: true,
          autoMarked: true,
          attendanceSession: { select: { id: true, scheduledDate: true, group: { select: { name: true } } } },
        },
      }),
      // Contact-log notes are never shown to the servant they concern.
      user.id === servantId
        ? Promise.resolve([] as any[])
        : this.prisma.servantContactLog.findMany({
            where: { servantId, schoolId: ctx.schoolId },
            orderBy: { contactedAt: 'desc' },
            take: HISTORY_FOLLOW_UP_LIMIT,
            select: {
              id: true,
              contactedAt: true,
              note: true,
              contactor: { select: { firstName: true, lastName: true } },
            },
          }),
    ]);

    const newestFirst = [...records].sort(
      (a, b) => b.attendanceSession.scheduledDate.getTime() - a.attendanceSession.scheduledDate.getTime(),
    );
    const stats = computeServantStats(
      newestFirst.map((r) => ({ status: r.status as ServantStatus, sessionDate: r.attendanceSession.scheduledDate })),
      new Date(),
    );

    return {
      servant: { id: target.id, name: displayName(target), nameAr: displayNameAr(target) },
      stats,
      records: newestFirst.slice(0, HISTORY_RECORD_LIMIT).map((r) => ({
        sessionId: r.attendanceSession.id,
        date: r.attendanceSession.scheduledDate.toISOString(),
        groupName: r.attendanceSession.group?.name ?? null,
        status: r.status as ServantStatus,
        autoMarked: r.autoMarked,
        note: r.note ?? null,
      })),
      followUps: followUps.map((f: any) => ({
        id: f.id,
        contactedAt: f.contactedAt.toISOString(),
        contactedByName: f.contactor ? displayName(f.contactor) : '',
        note: f.note ?? null,
      })),
    };
  }

  /**
   * Log that someone reached out to a servant. Priests, admins and super admins
   * may log for anyone in the school; group and level leaders only for servants
   * in their own scope. Principals are view-only, and nobody logs about themselves
   * (that would clear their own check-in).
   */
  async addFollowUp(user: AuthUser, servantId: string, note?: string): Promise<{ id: string; contactedAt: string }> {
    const roles = user.roles ?? [];
    if (!canLogFollowUps(roles)) throw new ForbiddenException('You cannot log follow-ups');
    const privileged = roles.some((r) => FOLLOW_UP_SCHOOL_ROLES.includes(r));
    const leaderRoles = roles.filter((r) => LEADER_ROLES.includes(r));
    if (servantId === user.id) throw new ForbiddenException('You cannot log a follow-up about yourself');

    // Not privileged: only the leader roles count, so a principal who also leads a group stays inside it.
    const ctx = await this.buildContext(user, privileged ? ['admin'] : leaderRoles);
    await this.loadTarget(ctx, user, servantId);

    const trimmed = note?.trim();
    const log = await this.prisma.servantContactLog.create({
      data: { schoolId: ctx.schoolId, servantId, contactedBy: user.id, note: trimmed ? trimmed : null },
      select: { id: true, contactedAt: true },
    });
    return { id: log.id, contactedAt: log.contactedAt.toISOString() };
  }

  /** Name search for the "+ Add" substitute picker: school-wide, deliberately not scoped to the viewer's group. */
  async searchRoster(
    user: AuthUser,
    q: string,
  ): Promise<Array<{ id: string; name: string; firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null }>> {
    // Only a string is searched (a repeated ?q= can arrive as an array); the length is capped.
    const query = (typeof q === 'string' ? q : '').trim().slice(0, ROSTER_SEARCH_MAX_CHARS);
    const terms = query.split(/\s+/).filter(Boolean);
    if (query.length < ROSTER_SEARCH_MIN_CHARS) return [];
    const schoolId = await this.schoolIdOf(user);

    const users = await this.prisma.user.findMany({
      where: {
        schoolId,
        isActive: true,
        deletedAt: null,
        userRoles: { some: { role: { name: { in: [...RECORDABLE_ROLE_NAMES] } } } },
        AND: terms.map((term) => ({
          OR: (['firstName', 'lastName', 'firstNameAr', 'lastNameAr'] as const).map((field) => ({
            [field]: { contains: term, mode: 'insensitive' as const },
          })),
        })),
      },
      select: { id: true, firstName: true, lastName: true, firstNameAr: true, lastNameAr: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      take: ROSTER_SEARCH_LIMIT,
    });
    // `name` stays for compatibility; clients show the Arabic fields when present.
    return users.map((u) => ({
      id: u.id,
      name: displayName(u),
      firstName: u.firstName,
      lastName: u.lastName,
      firstNameAr: u.firstNameAr ?? null,
      lastNameAr: u.lastNameAr ?? null,
    }));
  }

  // ---------------------------------------------------------------------------

  private async schoolIdOf(user: AuthUser): Promise<string> {
    if (user.schoolId) return user.schoolId;
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { schoolId: true } });
    if (!row?.schoolId) throw new ForbiddenException('No school for this user');
    return row.schoolId;
  }

  /** School, scope and a memoizing group resolver for one request. `roles` picks which roles grant scope. */
  private async buildContext(user: AuthUser, roles: string[]): Promise<ViewerContext> {
    let viewer: { schoolId: string | null; metadata: unknown } | null | undefined;
    const loadViewer = async () =>
      (viewer ??= await this.prisma.user.findUnique({ where: { id: user.id }, select: { schoolId: true, metadata: true } }));

    const schoolId = user.schoolId ?? (await loadViewer())?.schoolId;
    if (!schoolId) throw new ForbiddenException('No school for this user');

    // Servants often share the same group/grade, so resolve each assignment once.
    const cache = new Map<string, Promise<string[]>>();
    const groupIdsFor = (meta: any) => {
      const key = `${meta?.groupId ?? ''}|${meta?.gradeId ?? ''}`;
      let hit = cache.get(key);
      if (!hit) {
        hit = resolveAssignmentGroupIds(this.prisma, meta, schoolId);
        cache.set(key, hit);
      }
      return hit;
    };

    let scope: ViewerScope = { kind: 'self' };
    if (roles.some((r) => SCHOOL_SCOPE_ROLES.includes(r))) {
      scope = { kind: 'school' };
    } else if (roles.some((r) => LEADER_ROLES.includes(r))) {
      const meta = ((await loadViewer())?.metadata as any) ?? {};
      const groupIds = roles.includes('group_leader') ? await groupIdsFor(meta) : [];
      if (groupIds.length > 0) scope = { kind: 'group', groupIds };
      else if (roles.includes('level_leader') && meta.levelId) scope = { kind: 'level', levelId: meta.levelId };
    }
    return { schoolId, scope, groupIdsFor };
  }

  /**
   * The servant a history or follow-up is about, or 403 when they do not exist,
   * belong to another school, are deleted, hold no servant role, or fall outside
   * the viewer's scope. Viewers may always read their own history.
   */
  private async loadTarget(ctx: ViewerContext, user: AuthUser, servantId: string) {
    const target = await this.prisma.user.findUnique({
      where: { id: servantId },
      select: { ...USER_SELECT, schoolId: true, deletedAt: true, userRoles: { select: { role: { select: { name: true } } } } },
    });
    const roleNames = (target?.userRoles ?? []).map((ur: any) => ur.role?.name);
    const recordable: readonly string[] = RECORDABLE_ROLE_NAMES;
    if (!target || target.deletedAt || target.schoolId !== ctx.schoolId || !roleNames.some((n: string) => recordable.includes(n))) {
      throw new ForbiddenException('Servant not available');
    }
    if (target.id !== user.id && !(await this.isInScope(ctx, target))) {
      throw new ForbiddenException('Servant is outside your scope');
    }
    return target;
  }

  /** Callers handle "the viewer themselves" before asking, so 'self' scope never matches anyone else. */
  private async isInScope(ctx: ViewerContext, target: { metadata: unknown }): Promise<boolean> {
    const { scope } = ctx;
    const meta = (target.metadata as any) ?? {};
    switch (scope.kind) {
      case 'school':
        return true;
      case 'self':
        return false;
      case 'level':
        return meta.levelId === scope.levelId;
      case 'group':
        return (await ctx.groupIdsFor(meta)).some((g) => scope.groupIds.includes(g));
    }
  }

  private async namesById(model: 'group' | 'level', ids: Array<string | null>): Promise<Map<string, { name: string; nameAr: string | null }>> {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (unique.length === 0) return new Map();
    const rows: Array<{ id: string; name: string; nameAr?: string | null }> = await (this.prisma[model] as any).findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true, nameAr: true },
    });
    return new Map(rows.map((r) => [r.id, { name: r.name, nameAr: r.nameAr ?? null }]));
  }
}
