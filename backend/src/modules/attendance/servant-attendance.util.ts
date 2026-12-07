/**
 * Pure rules for servant attendance. Dependency-free on purpose: no Nest or
 * Prisma imports, so everything here is unit-testable without a database.
 */

/** Roles whose holders are expected to attend a class session. */
export const SERVANT_ROLE_NAMES = ['servant', 'group_leader', 'level_leader'] as const;
/**
 * Roles that may hold a servant attendance record (e.g. via "+ Add").
 * Expected-servant matching uses SERVANT_ROLE_NAMES only.
 */
export const RECORDABLE_ROLE_NAMES = [...SERVANT_ROLE_NAMES, 'priest'] as const;

/** Consecutive missed sessions before a servant needs a check-in. */
export const SERVANT_ABSENCE_THRESHOLD = 2;
/** Attendance rate looks at this many weeks back. */
export const RATE_WINDOW_WEEKS = 12;
/** An absence older than this many weeks no longer prompts a check-in. */
export const STALE_ABSENCE_WEEKS = 6;

export type ServantStatus = 'present' | 'late' | 'absent' | 'excused';

export interface ServantRecordLite {
  status: ServantStatus;
  sessionDate: Date;
}

export interface ServantStats {
  rate: number | null;
  attended: number;
  counted: number;
  recordCount: number;
  lastAttendedAt: Date | null;
  lastAbsentAt: Date | null;
  missedStreak: number;
}

const WEEK_MS = 7 * 24 * 3600 * 1000;
const withinWeeks = (date: Date, weeks: number, now: Date) =>
  now.getTime() - date.getTime() <= weeks * WEEK_MS;

export function computeServantStats(records: ServantRecordLite[], now: Date): ServantStats {
  const newestFirst = [...records].sort((a, b) => b.sessionDate.getTime() - a.sessionDate.getTime());

  let attended = 0;
  let absent = 0;
  for (const r of newestFirst) {
    if (!withinWeeks(r.sessionDate, RATE_WINDOW_WEEKS, now)) continue;
    if (r.status === 'present' || r.status === 'late') attended++;
    else if (r.status === 'absent') absent++;
  }
  const counted = attended + absent;

  let missedStreak = 0;
  for (const r of newestFirst) {
    if (r.status === 'excused') continue;
    if (r.status === 'absent') missedStreak++;
    else break;
  }

  const lastAbsentAt = newestFirst.find((r) => r.status === 'absent')?.sessionDate ?? null;
  const lastAttendedAt =
    newestFirst.find((r) => r.status === 'present' || r.status === 'late')?.sessionDate ?? null;

  return {
    rate: counted === 0 ? null : Math.round((attended / counted) * 100),
    attended,
    counted,
    recordCount: records.length,
    lastAttendedAt,
    lastAbsentAt,
    missedStreak,
  };
}

export function needsCheckIn(stats: ServantStats, lastFollowUpAt: Date | null, now: Date): boolean {
  if (stats.missedStreak < SERVANT_ABSENCE_THRESHOLD) return false;
  if (!stats.lastAbsentAt || !withinWeeks(stats.lastAbsentAt, STALE_ABSENCE_WEEKS, now)) return false;
  return lastFollowUpAt === null || lastFollowUpAt.getTime() < stats.lastAbsentAt.getTime();
}

export interface ServantAssignment {
  groupIds: string[];
  levelId?: string | null;
  gradeId?: string | null;
  teachingGender?: string | null;
}

export interface SessionScope {
  groupId: string;
  levelId?: string | null;
  gradeId?: string | null;
  ownerTeachingGender?: string | null;
}

/** 'male' / 'female' stay as-is; 'both', empty and unset mean "no restriction". */
const specificGender = (g?: string | null) => (g && g !== 'both' ? g : null);

export function isExpectedServant(a: ServantAssignment, s: SessionScope): boolean {
  if (!a.groupIds.includes(s.groupId)) return false;
  if (a.levelId && s.levelId && a.levelId !== s.levelId) return false;
  if (a.gradeId && s.gradeId && a.gradeId !== s.gradeId) return false;
  const owner = specificGender(s.ownerTeachingGender);
  const servant = specificGender(a.teachingGender);
  if (owner && servant && owner !== servant) return false;
  return true;
}

/**
 * Resolve the group IDs a servant is assigned to, from the assignment stored in
 * user.metadata (group, optionally + level, + grade). A grade is resolved through
 * SchoolGrade (each grade maps to one or more groups).
 */
export async function resolveAssignmentGroupIds(
  prisma: { schoolGrade: { findMany: Function } },
  meta: any,
  schoolId: string,
): Promise<string[]> {
  const groupId = meta?.groupId as string | undefined;
  const gradeId = meta?.gradeId as string | undefined;

  let groupIds: string[] = [];
  if (groupId) {
    groupIds = [groupId];
  } else if (gradeId) {
    const grades = await prisma.schoolGrade.findMany({
      where: { schoolId, id: gradeId },
      select: { groupId: true },
    });
    groupIds = grades.map((g: any) => g.groupId).filter(Boolean);
  }

  if (gradeId && groupIds.length > 0) {
    const grades = await prisma.schoolGrade.findMany({
      where: { schoolId, id: gradeId, groupId: { in: groupIds } },
      select: { groupId: true },
    });
    const gradeGroupIds = new Set(grades.map((g: any) => g.groupId));
    groupIds = groupIds.filter((g) => gradeGroupIds.has(g));
  }

  return groupIds;
}

/**
 * "Last N classes" in Arabic with correct number agreement (mirrors the frontend missedLabel):
 * 1 singular, 2 dual, 3-10 plural, 11+ singular again.
 */
export function missedClassesPhraseAr(n: number): string {
  if (n === 1) return 'آخر حصة';
  if (n === 2) return 'آخر حصتين';
  return n <= 10 ? `آخر ${n} حصص` : `آخر ${n} حصة`;
}
