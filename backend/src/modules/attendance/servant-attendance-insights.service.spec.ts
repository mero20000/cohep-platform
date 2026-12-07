import { Test } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { ServantAttendanceInsightsService } from './servant-attendance-insights.service';
import { PrismaService } from '../../database/prisma.service';
import { CLASS_SESSION_FILTER } from './attendance-metrics';

const DAY = 24 * 3600 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);

interface FakeUser {
  id: string;
  firstName: string;
  lastName: string;
  firstNameAr?: string | null;
  lastNameAr?: string | null;
  schoolId?: string;
  isActive?: boolean;
  deletedAt?: Date | null;
  roles: string[];
  metadata: any;
}

describe('ServantAttendanceInsightsService', () => {
  let service: ServantAttendanceInsightsService;
  let users: FakeUser[];
  let records: Array<{ servantId: string; status: string; sessionDate: Date; sessionId?: string; note?: string | null; autoMarked?: boolean; groupName?: string | null }>;
  let contactLogs: Array<{ id: string; servantId: string; contactedAt: Date; contactedBy: string; note: string | null }>;

  const u = (id: string, first: string, roles: string[], metadata: any = {}, extra: Partial<FakeUser> = {}): FakeUser => ({
    id, firstName: first, lastName: 'X', firstNameAr: null, lastNameAr: null, schoolId: 'school-1', isActive: true, deletedAt: null, roles, metadata, ...extra,
  });

  const prismaMock: any = {
    user: { findMany: jest.fn(), findUnique: jest.fn() },
    servantAttendanceRecord: { findMany: jest.fn() },
    servantContactLog: { groupBy: jest.fn(), findMany: jest.fn(), create: jest.fn() },
    schoolGrade: { findMany: jest.fn() },
    group: { findMany: jest.fn() },
    level: { findMany: jest.fn() },
  };

  const wrap = (f: FakeUser) => ({ ...f, userRoles: f.roles.map((name) => ({ role: { name } })) });

  const absentStreak = (servantId: string, count: number) => {
    for (let i = 0; i < count; i++) records.push({ servantId, status: 'absent', sessionDate: daysAgo(7 * (i + 1)) });
  };

  const school = { id: 'viewer-school', roles: ['admin'], schoolId: 'school-1' };

  /** The summary's servant rows (the payload is `{ viewer, servants }`). */
  const rowsOf = async (user: any, query: any) => (await service.getSummary(user, query)).servants;

  beforeEach(async () => {
    jest.resetAllMocks();
    users = [];
    records = [];
    contactLogs = [];

    prismaMock.user.findUnique.mockImplementation(async ({ where }: any) => {
      const f = users.find((x) => x.id === where.id);
      return f ? wrap(f) : null;
    });
    prismaMock.user.findMany.mockImplementation(async ({ where, take }: any) => {
      let list = users.filter((f) => {
        if (where.schoolId && f.schoolId !== where.schoolId) return false;
        if (where.isActive !== undefined && f.isActive !== where.isActive) return false;
        if (where.deletedAt === null && f.deletedAt) return false;
        if (where.id && f.id !== where.id) return false;
        const names: string[] | undefined = where.userRoles?.some?.role?.name?.in;
        if (names && !f.roles.some((r) => names.includes(r))) return false;
        return true;
      });
      if (where.AND) {
        // roster search: every term must hit one of the name fields
        list = list.filter((f) =>
          where.AND.every((clause: any) =>
            clause.OR.some((c: any) => {
              const [field, cond] = Object.entries(c)[0] as [string, any];
              return String((f as any)[field] ?? '').toLowerCase().includes(String(cond.contains).toLowerCase());
            }),
          ),
        );
      }
      return (take ? list.slice(0, take) : list).map(wrap);
    });
    prismaMock.servantAttendanceRecord.findMany.mockImplementation(async ({ where }: any) =>
      records
        .filter((r) => (where.servantId.in ? where.servantId.in.includes(r.servantId) : where.servantId === r.servantId))
        .map((r) => ({
          servantId: r.servantId,
          status: r.status,
          note: r.note ?? null,
          autoMarked: r.autoMarked ?? false,
          attendanceSessionId: r.sessionId ?? 'sess',
          attendanceSession: { id: r.sessionId ?? 'sess', scheduledDate: r.sessionDate, group: r.groupName ? { name: r.groupName } : null },
        })),
    );
    prismaMock.servantContactLog.groupBy.mockImplementation(async ({ where }: any) => {
      const out: any[] = [];
      for (const id of where.servantId.in as string[]) {
        const mine = contactLogs.filter((l) => l.servantId === id);
        if (mine.length) out.push({ servantId: id, _max: { contactedAt: new Date(Math.max(...mine.map((l) => l.contactedAt.getTime()))) } });
      }
      return out;
    });
    prismaMock.servantContactLog.findMany.mockImplementation(async ({ where }: any) =>
      contactLogs
        .filter((l) => l.servantId === where.servantId)
        .sort((a, b) => b.contactedAt.getTime() - a.contactedAt.getTime())
        .map((l) => ({ ...l, contactor: { firstName: users.find((x) => x.id === l.contactedBy)?.firstName ?? '?', lastName: 'X' } })),
    );
    prismaMock.servantContactLog.create.mockImplementation(async ({ data }: any) => {
      const row = { id: `log-${contactLogs.length + 1}`, contactedAt: new Date(), note: null, ...data };
      contactLogs.push(row);
      return row;
    });
    prismaMock.schoolGrade.findMany.mockResolvedValue([]);
    prismaMock.group.findMany.mockResolvedValue([{ id: 'g1', name: 'Group One', nameAr: 'المجموعة الأولى' }, { id: 'g2', name: 'Group Two', nameAr: null }]);
    prismaMock.level.findMany.mockResolvedValue([{ id: 'l1', name: 'Level One', nameAr: 'المستوى الأول' }, { id: 'l2', name: 'Level Two', nameAr: null }]);

    const module = await Test.createTestingModule({
      providers: [ServantAttendanceInsightsService, { provide: PrismaService, useValue: prismaMock }],
    }).compile();
    service = module.get(ServantAttendanceInsightsService);
  });

  describe('resolveViewerScope', () => {
    it.each(['priest', 'principal', 'admin', 'super_admin'])('%s -> school', async (role) => {
      await expect(service.resolveViewerScope({ id: 'v', roles: [role], schoolId: 'school-1' })).resolves.toEqual({ kind: 'school' });
    });

    it('group_leader -> group of own metadata', async () => {
      users.push(u('gl', 'Gl', ['group_leader'], { groupId: 'g1' }));
      await expect(service.resolveViewerScope({ id: 'gl', roles: ['group_leader'], schoolId: 'school-1' })).resolves.toEqual({
        kind: 'group',
        groupIds: ['g1'],
      });
    });

    it('level_leader -> own level', async () => {
      users.push(u('ll', 'Ll', ['level_leader'], { levelId: 'l1' }));
      await expect(service.resolveViewerScope({ id: 'll', roles: ['level_leader'], schoolId: 'school-1' })).resolves.toEqual({
        kind: 'level',
        levelId: 'l1',
      });
    });

    it('servant and curriculum_manager -> self', async () => {
      await expect(service.resolveViewerScope({ id: 's', roles: ['servant'], schoolId: 'school-1' })).resolves.toEqual({ kind: 'self' });
      await expect(service.resolveViewerScope({ id: 'c', roles: ['curriculum_manager'], schoolId: 'school-1' })).resolves.toEqual({ kind: 'self' });
    });

    it('the highest scope across roles wins', async () => {
      users.push(u('gl', 'Gl', ['group_leader'], { groupId: 'g1' }));
      await expect(service.resolveViewerScope({ id: 'gl', roles: ['servant', 'group_leader', 'priest'], schoolId: 'school-1' })).resolves.toEqual({ kind: 'school' });
    });

    it('group leader with no resolvable group falls back to self (not school-wide)', async () => {
      users.push(u('gl', 'Gl', ['group_leader'], {}));
      await expect(service.resolveViewerScope({ id: 'gl', roles: ['group_leader'], schoolId: 'school-1' })).resolves.toEqual({ kind: 'self' });
    });

    it('a level leader with no level on file falls back to self', async () => {
      users.push(u('ll', 'Ll', ['level_leader'], {}));
      await expect(service.resolveViewerScope({ id: 'll', roles: ['level_leader'], schoolId: 'school-1' })).resolves.toEqual({ kind: 'self' });
    });
  });

  describe('getSummary', () => {
    it('school scope lists servants with no records as recordCount 0 and rate null', async () => {
      users.push(u('a', 'Anna', ['servant'], { groupId: 'g1', levelId: 'l1' }), u('b', 'Boula', ['servant'], { groupId: 'g1' }));
      records.push({ servantId: 'a', status: 'present', sessionDate: daysAgo(7) });

      const rows = await rowsOf(school, {});

      const byId = Object.fromEntries(rows.map((r) => [r.servantId, r]));
      expect(rows).toHaveLength(2);
      expect(byId.a.stats).toEqual(expect.objectContaining({ recordCount: 1, rate: 100 }));
      expect(byId.b.stats).toEqual(expect.objectContaining({ recordCount: 0, rate: null }));
      expect(byId.a).toEqual(expect.objectContaining({ name: 'Anna X', nameAr: null, groupId: 'g1', groupName: 'Group One', levelId: 'l1', levelName: 'Level One', lastFollowUpAt: null }));
    });

    it('builds nameAr only when both Arabic names exist', async () => {
      users.push(
        u('a', 'Anna', ['servant'], { groupId: 'g1' }, { firstNameAr: 'آنا', lastNameAr: 'ص' }),
        u('b', 'Boula', ['servant'], { groupId: 'g1' }, { firstNameAr: 'بولا', lastNameAr: null }),
      );
      const rows = await rowsOf(school, {});
      const byId = Object.fromEntries(rows.map((r) => [r.servantId, r]));
      expect(byId.a.nameAr).toBe('آنا ص');
      expect(byId.b.nameAr).toBeNull();
    });

    it('loads records and contact logs in one query each, counting only completed non-deleted class sessions of the school', async () => {
      users.push(u('a', 'Anna', ['servant'], { groupId: 'g1' }), u('b', 'Boula', ['servant'], { groupId: 'g1' }), u('c', 'Cyril', ['servant'], { groupId: 'g1' }));

      await rowsOf(school, {});

      expect(prismaMock.servantAttendanceRecord.findMany).toHaveBeenCalledTimes(1);
      expect(prismaMock.servantContactLog.groupBy).toHaveBeenCalledTimes(1);
      const where = prismaMock.servantAttendanceRecord.findMany.mock.calls[0][0].where;
      expect(where.servantId).toEqual({ in: expect.arrayContaining(['a', 'b', 'c']) });
      expect(where.attendanceSession).toEqual({ schoolId: 'school-1', status: 'completed', deletedAt: null, AND: [CLASS_SESSION_FILTER] });
      expect(prismaMock.servantContactLog.groupBy.mock.calls[0][0].where).toEqual(expect.objectContaining({ schoolId: 'school-1' }));
    });

    it('only enumerates active, non-deleted servants of the same school', async () => {
      users.push(
        u('a', 'Anna', ['servant'], { groupId: 'g1' }),
        u('gone', 'Gone', ['servant'], { groupId: 'g1' }, { deletedAt: new Date() }),
        u('off', 'Off', ['servant'], { groupId: 'g1' }, { isActive: false }),
        u('other', 'Other', ['servant'], { groupId: 'g1' }, { schoolId: 'school-2' }),
        u('student-like', 'Plain', ['student'], { groupId: 'g1' }),
        u('priest', 'Father', ['priest'], {}),
      );
      // A record held by a user who is no longer enumerable must not break anything.
      records.push({ servantId: 'gone', status: 'absent', sessionDate: daysAgo(7) }, { servantId: 'a', status: 'present', sessionDate: daysAgo(7) });

      const rows = await rowsOf(school, {});

      expect(rows.map((r) => r.servantId)).toEqual(['a']);
    });

    it('group leader sees only servants resolving to own group', async () => {
      users.push(
        u('gl', 'Lead', ['group_leader'], { groupId: 'g1' }),
        u('a', 'Anna', ['servant'], { groupId: 'g1' }),
        u('b', 'Boula', ['servant'], { groupId: 'g2' }),
        u('c', 'Cyril', ['servant'], {}),
      );

      const rows = await rowsOf({ id: 'gl', roles: ['group_leader'], schoolId: 'school-1' }, {});

      expect(rows.map((r) => r.servantId).sort()).toEqual(['a', 'gl']);
    });

    it('resolves a grade-assigned servant to the grade\'s groups', async () => {
      users.push(u('a', 'Anna', ['servant'], { gradeId: 'gr1' }), u('b', 'Boula', ['servant'], { groupId: 'g2' }));
      prismaMock.schoolGrade.findMany.mockImplementation(async ({ where }: any) => (where.id === 'gr1' ? [{ groupId: 'g1' }] : []));

      const rows = await rowsOf(school, { groupId: 'g1' });

      expect(rows.map((r) => r.servantId)).toEqual(['a']);
      expect(rows[0].groupId).toBe('g1');
    });

    it('level leader sees only servants in own level', async () => {
      users.push(
        u('ll', 'Lead', ['level_leader'], { levelId: 'l1' }),
        u('a', 'Anna', ['servant'], { groupId: 'g1', levelId: 'l1' }),
        u('b', 'Boula', ['servant'], { groupId: 'g1', levelId: 'l2' }),
        u('c', 'Cyril', ['servant'], { groupId: 'g1' }),
      );

      const rows = await rowsOf({ id: 'll', roles: ['level_leader'], schoolId: 'school-1' }, {});

      expect(rows.map((r) => r.servantId).sort()).toEqual(['a', 'll']);
    });

    it.each([
      ['priest', true],
      ['admin', true],
      ['super_admin', true],
      ['principal', false],
      ['servant', false],
      ['curriculum_manager', false],
      ['group_leader', true],
      ['level_leader', true],
    ])('viewer.canFollowUp for %s is %s', async (role, expected) => {
      users.push(u('v', 'Viewer', [role], { groupId: 'g1', levelId: 'l1' }));
      const res = await service.getSummary({ id: 'v', roles: [role], schoolId: 'school-1' }, {});
      expect(res.viewer).toEqual({ canFollowUp: expected });
    });

    it('viewer.canFollowUp is true when a principal also leads a group (matches addFollowUp)', async () => {
      users.push(u('v', 'Viewer', ['principal', 'group_leader'], { groupId: 'g1' }));
      const res = await service.getSummary({ id: 'v', roles: ['principal', 'group_leader'], schoolId: 'school-1' }, {});
      expect(res.viewer.canFollowUp).toBe(true);
    });

    it.each([
      ['group_leader', { groupId: 'g1' }],
      ['level_leader', { levelId: 'l1' }],
      ['priest', { groupId: 'g1' }],
    ])('a %s\'s own row never needs a check-in, while others in scope still do', async (role, meta) => {
      users.push(
        u('me', 'Me', [role, 'servant'], { groupId: 'g1', levelId: 'l1', ...meta }),
        u('a', 'Anna', ['servant'], { groupId: 'g1', levelId: 'l1' }),
      );
      absentStreak('me', 3);
      absentStreak('a', 3);
      contactLogs.push({ id: 'x', servantId: 'me', contactedAt: daysAgo(1), contactedBy: 'a', note: 'secret' });

      const rows = await rowsOf({ id: 'me', roles: [role, 'servant'], schoolId: 'school-1' }, {});

      const mine = rows.find((r) => r.servantId === 'me');
      expect(mine).toEqual(expect.objectContaining({ needsCheckIn: false, lastFollowUpAt: null }));
      expect(mine!.stats.missedStreak).toBe(3);
      expect(rows.find((r) => r.servantId === 'a')!.needsCheckIn).toBe(true);
      expect(JSON.stringify(rows)).not.toContain('secret');
    });

    it('a school-scope viewer who is also a listed servant gets needsCheckIn false on their own row', async () => {
      users.push(u('me', 'Me', ['admin', 'servant'], { groupId: 'g1' }));
      absentStreak('me', 3);
      const rows = await rowsOf({ id: 'me', roles: ['admin', 'servant'], schoolId: 'school-1' }, {});
      expect(rows).toEqual([expect.objectContaining({ servantId: 'me', needsCheckIn: false, lastFollowUpAt: null })]);
    });

    it('a group leader passing another groupId still sees only their own group\'s servants', async () => {
      users.push(
        u('gl', 'Lead', ['group_leader'], { groupId: 'g1' }),
        u('a', 'Anna', ['servant'], { groupId: 'g1' }),
        u('b', 'Boula', ['servant'], { groupId: 'g2' }),
      );
      const gl = { id: 'gl', roles: ['group_leader'], schoolId: 'school-1' };

      expect(await rowsOf(gl, { groupId: 'g2' })).toEqual([]);
      expect((await rowsOf(gl, { groupId: 'g1' })).map((r) => r.servantId).sort()).toEqual(['a', 'gl']);
    });

    it('a level leader passing another levelId still sees only their own level\'s servants', async () => {
      users.push(
        u('ll', 'Lead', ['level_leader'], { levelId: 'l1' }),
        u('a', 'Anna', ['servant'], { groupId: 'g1', levelId: 'l1' }),
        u('b', 'Boula', ['servant'], { groupId: 'g1', levelId: 'l2' }),
      );
      const ll = { id: 'll', roles: ['level_leader'], schoolId: 'school-1' };

      expect(await rowsOf(ll, { levelId: 'l2' })).toEqual([]);
      expect((await rowsOf(ll, { levelId: 'l1' })).map((r) => r.servantId).sort()).toEqual(['a', 'll']);
    });

    it('a group leader with no resolvable group sees only their own row', async () => {
      users.push(u('gl', 'Lead', ['group_leader'], {}), u('a', 'Anna', ['servant'], { groupId: 'g1' }));
      const rows = await rowsOf({ id: 'gl', roles: ['group_leader'], schoolId: 'school-1' }, {});
      expect(rows.map((r) => r.servantId)).toEqual(['gl']);
    });

    it('applies the groupId and levelId filters on top of the scope', async () => {
      users.push(
        u('a', 'Anna', ['servant'], { groupId: 'g1', levelId: 'l1' }),
        u('b', 'Boula', ['servant'], { groupId: 'g2', levelId: 'l1' }),
        u('c', 'Cyril', ['servant'], { groupId: 'g1', levelId: 'l2' }),
      );
      expect((await rowsOf(school, { groupId: 'g1' })).map((r) => r.servantId).sort()).toEqual(['a', 'c']);
      expect((await rowsOf(school, { levelId: 'l1' })).map((r) => r.servantId).sort()).toEqual(['a', 'b']);
      expect((await rowsOf(school, { groupId: 'g1', levelId: 'l1' })).map((r) => r.servantId)).toEqual(['a']);
    });

    it('servant sees only self and lastFollowUpAt null, even when a follow-up exists', async () => {
      users.push(u('me', 'Me', ['servant'], { groupId: 'g1' }), u('b', 'Boula', ['servant'], { groupId: 'g1' }));
      contactLogs.push({ id: 'x', servantId: 'me', contactedAt: daysAgo(1), contactedBy: 'b', note: 'secret' });
      absentStreak('me', 3);

      const rows = await rowsOf({ id: 'me', roles: ['servant'], schoolId: 'school-1' }, {});

      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual(expect.objectContaining({ servantId: 'me', lastFollowUpAt: null, needsCheckIn: false }));
      expect(JSON.stringify(rows)).not.toContain('secret');
    });

    it('needsCheckIn first, then longer missed streak, then name', async () => {
      users.push(
        u('a', 'Anna', ['servant'], { groupId: 'g1' }), // fine
        u('b', 'Boula', ['servant'], { groupId: 'g1' }), // needs check-in, streak 2
        u('c', 'Cyril', ['servant'], { groupId: 'g1' }), // needs check-in, streak 3
        u('d', 'Dina', ['servant'], { groupId: 'g1' }), // streak 3 but already followed up
      );
      records.push({ servantId: 'a', status: 'present', sessionDate: daysAgo(7) });
      absentStreak('b', 2);
      absentStreak('c', 3);
      absentStreak('d', 3);
      contactLogs.push({ id: 'l', servantId: 'd', contactedAt: daysAgo(0.5), contactedBy: 'a', note: null });

      const rows = await rowsOf(school, {});

      expect(rows.map((r) => [r.servantId, r.needsCheckIn])).toEqual([['c', true], ['b', true], ['d', false], ['a', false]]);
      expect(rows.find((r) => r.servantId === 'd')!.lastFollowUpAt).toEqual(expect.any(String));
    });
  });

  describe('getHistory', () => {
    beforeEach(() => {
      users.push(
        u('gl', 'Lead', ['group_leader'], { groupId: 'g1' }),
        u('a', 'Anna', ['servant'], { groupId: 'g1' }),
        u('b', 'Boula', ['servant'], { groupId: 'g2' }),
      );
    });

    it('403 for a servant outside scope', async () => {
      await expect(service.getHistory({ id: 'gl', roles: ['group_leader'], schoolId: 'school-1' }, 'b')).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.getHistory({ id: 'a', roles: ['servant'], schoolId: 'school-1' }, 'b')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('level leader gets 403 for a servant outside their level', async () => {
      users.push(
        u('ll', 'Lead', ['level_leader'], { levelId: 'l1' }),
        u('in', 'Inside', ['servant'], { groupId: 'g1', levelId: 'l1' }),
        u('out', 'Outside', ['servant'], { groupId: 'g1', levelId: 'l2' }),
        u('none', 'NoLevel', ['servant'], { groupId: 'g1' }),
      );
      const ll = { id: 'll', roles: ['level_leader'], schoolId: 'school-1' };

      await expect(service.getHistory(ll, 'in')).resolves.toEqual(expect.objectContaining({ servant: expect.objectContaining({ id: 'in' }) }));
      await expect(service.getHistory(ll, 'out')).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.getHistory(ll, 'none')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('403 for an unknown, soft-deleted or other-school user', async () => {
      users.push(u('gone', 'Gone', ['servant'], { groupId: 'g1' }, { deletedAt: new Date() }), u('o', 'Other', ['servant'], { groupId: 'g1' }, { schoolId: 'school-2' }));
      for (const id of ['nope', 'gone', 'o']) {
        await expect(service.getHistory(school, id)).rejects.toBeInstanceOf(ForbiddenException);
      }
    });

    it('returns records newest first, stats and follow-ups for an in-scope servant', async () => {
      records.push(
        { servantId: 'a', status: 'present', sessionDate: daysAgo(14), sessionId: 's1', groupName: 'Group One', note: 'sick kid' },
        { servantId: 'a', status: 'absent', sessionDate: daysAgo(7), sessionId: 's2', groupName: null, autoMarked: true },
      );
      contactLogs.push({ id: 'f1', servantId: 'a', contactedAt: daysAgo(1), contactedBy: 'gl', note: 'called' });

      const res = await service.getHistory({ id: 'gl', roles: ['group_leader'], schoolId: 'school-1' }, 'a');

      expect(res.servant).toEqual({ id: 'a', name: 'Anna X', nameAr: null });
      expect(res.stats).toEqual(expect.objectContaining({ recordCount: 2, missedStreak: 1 }));
      expect(res.records).toEqual([
        { sessionId: 's2', date: expect.any(String), groupName: null, status: 'absent', autoMarked: true, note: null },
        { sessionId: 's1', date: expect.any(String), groupName: 'Group One', status: 'present', autoMarked: false, note: 'sick kid' },
      ]);
      expect(res.followUps).toEqual([{ id: 'f1', contactedAt: expect.any(String), contactedByName: 'Lead X', note: 'called' }]);
    });

    it('scopes the records query to completed non-deleted class sessions of the school', async () => {
      await service.getHistory(school, 'a');
      const where = prismaMock.servantAttendanceRecord.findMany.mock.calls[0][0].where;
      expect(where.servantId).toBe('a');
      expect(where.attendanceSession).toEqual({ schoolId: 'school-1', status: 'completed', deletedAt: null, AND: [CLASS_SESSION_FILTER] });
    });

    it('returns [] followUps when viewer is the servant', async () => {
      contactLogs.push({ id: 'f1', servantId: 'a', contactedAt: daysAgo(1), contactedBy: 'gl', note: 'secret' });

      const res = await service.getHistory({ id: 'a', roles: ['servant'], schoolId: 'school-1' }, 'a');

      expect(res.followUps).toEqual([]);
      expect(prismaMock.servantContactLog.findMany).not.toHaveBeenCalled();
    });

    it('returns [] followUps even when the servant is a priest viewing their own history', async () => {
      users.push(u('pr', 'Father', ['priest'], {}));
      contactLogs.push({ id: 'f2', servantId: 'pr', contactedAt: daysAgo(1), contactedBy: 'a', note: 'secret' });

      const res = await service.getHistory({ id: 'pr', roles: ['priest'], schoolId: 'school-1' }, 'pr');

      expect(res.followUps).toEqual([]);
    });
  });

  describe('addFollowUp', () => {
    beforeEach(() => {
      users.push(
        u('gl', 'Lead', ['group_leader'], { groupId: 'g1' }),
        u('a', 'Anna', ['servant'], { groupId: 'g1' }),
        u('b', 'Boula', ['servant'], { groupId: 'g2' }),
      );
    });

    it('principal gets 403', async () => {
      await expect(service.addFollowUp({ id: 'p', roles: ['principal'], schoolId: 'school-1' }, 'a', 'hi')).rejects.toBeInstanceOf(ForbiddenException);
      expect(prismaMock.servantContactLog.create).not.toHaveBeenCalled();
    });

    it('a plain servant gets 403', async () => {
      await expect(service.addFollowUp({ id: 'a', roles: ['servant'], schoolId: 'school-1' }, 'a')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('group leader logs for in-scope servant; 403 for out-of-scope', async () => {
      const gl = { id: 'gl', roles: ['group_leader'], schoolId: 'school-1' };

      const res = await service.addFollowUp(gl, 'a', '  called him  ');

      expect(res).toEqual({ id: expect.any(String), contactedAt: expect.any(String) });
      expect(prismaMock.servantContactLog.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: { schoolId: 'school-1', servantId: 'a', contactedBy: 'gl', note: 'called him' } }),
      );
      await expect(service.addFollowUp(gl, 'b')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('level leader gets 403 for a servant outside their level', async () => {
      users.push(
        u('ll', 'LvLead', ['level_leader'], { levelId: 'l1' }),
        u('in', 'Inside', ['servant'], { groupId: 'g1', levelId: 'l1' }),
        u('out', 'Outside', ['servant'], { groupId: 'g1', levelId: 'l2' }),
      );
      const ll = { id: 'll', roles: ['level_leader'], schoolId: 'school-1' };

      await expect(service.addFollowUp(ll, 'in')).resolves.toEqual(expect.objectContaining({ id: expect.any(String) }));
      await expect(service.addFollowUp(ll, 'out')).rejects.toBeInstanceOf(ForbiddenException);
      expect(prismaMock.servantContactLog.create).toHaveBeenCalledTimes(1);
    });

    it.each(['priest', 'admin', 'super_admin'])('%s can log for any servant in the school', async (role) => {
      await expect(service.addFollowUp({ id: 'v', roles: [role], schoolId: 'school-1' }, 'b')).resolves.toEqual(expect.objectContaining({ id: expect.any(String) }));
    });

    it('stores an empty note as null', async () => {
      await service.addFollowUp({ id: 'v', roles: ['admin'], schoolId: 'school-1' }, 'a', '   ');
      expect(prismaMock.servantContactLog.create.mock.calls[0][0].data.note).toBeNull();
    });

    it('403 for a servant in another school, or a leader logging about themselves', async () => {
      users.push(u('o', 'Other', ['servant'], { groupId: 'g1' }, { schoolId: 'school-2' }));
      await expect(service.addFollowUp({ id: 'v', roles: ['admin'], schoolId: 'school-1' }, 'o')).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.addFollowUp({ id: 'gl', roles: ['group_leader'], schoolId: 'school-1' }, 'gl')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('a principal who is also a group leader may log only inside the group', async () => {
      const both = { id: 'gl', roles: ['principal', 'group_leader'], schoolId: 'school-1' };
      await expect(service.addFollowUp(both, 'a')).resolves.toBeDefined();
      await expect(service.addFollowUp(both, 'b')).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('a new follow-up clears needsCheckIn in the next summary', async () => {
      absentStreak('a', 3);

      const before = await rowsOf(school, {});
      expect(before.find((r) => r.servantId === 'a')!.needsCheckIn).toBe(true);

      await service.addFollowUp({ id: 'gl', roles: ['group_leader'], schoolId: 'school-1' }, 'a', 'spoke to him');

      const after = await rowsOf(school, {});
      const row = after.find((r) => r.servantId === 'a')!;
      expect(row.needsCheckIn).toBe(false);
      expect(row.lastFollowUpAt).toEqual(expect.any(String));
    });
  });

  describe('summary Arabic group and level names', () => {
    it('rows carry groupNameAr / levelNameAr (null when none) and the lookups select nameAr', async () => {
      users.push(
        u('a', 'Anna', ['servant'], { groupId: 'g1', levelId: 'l1' }),
        u('b', 'Boula', ['servant'], { groupId: 'g2', levelId: 'l2' }),
      );
      const rows = await rowsOf(school, {});
      const byId = Object.fromEntries(rows.map((r) => [r.servantId, r]));
      expect(byId.a).toEqual(expect.objectContaining({ groupName: 'Group One', groupNameAr: 'المجموعة الأولى', levelName: 'Level One', levelNameAr: 'المستوى الأول' }));
      expect(byId.b).toEqual(expect.objectContaining({ groupName: 'Group Two', groupNameAr: null, levelName: 'Level Two', levelNameAr: null }));
      expect(prismaMock.group.findMany.mock.calls[0][0].select).toEqual({ id: true, name: true, nameAr: true });
      expect(prismaMock.level.findMany.mock.calls[0][0].select).toEqual({ id: true, name: true, nameAr: true });
    });
  });

  describe('searchRoster', () => {
    beforeEach(() => {
      users.push(
        u('a', 'Anna', ['servant'], { groupId: 'g1' }),
        u('b', 'Annabel', ['servant'], { groupId: 'g2' }),
        u('pr', 'Annas', ['priest'], {}),
        u('st', 'Annie', ['student'], {}),
        u('o', 'Annette', ['servant'], { groupId: 'g1' }, { schoolId: 'school-2' }),
        u('gone', 'Annick', ['servant'], { groupId: 'g1' }, { deletedAt: new Date() }),
      );
    });

    it('returns id, name and the four name fields, ignores viewer\'s group, same school, priests included', async () => {
      const res = await service.searchRoster({ id: 'gl', roles: ['group_leader'], schoolId: 'school-1' }, 'ann');

      const names = (id: string, firstName: string) => ({ id, name: `${firstName} X`, firstName, lastName: 'X', firstNameAr: null, lastNameAr: null });
      expect(res).toEqual([names('a', 'Anna'), names('b', 'Annabel'), names('pr', 'Annas')]);
      const where = prismaMock.user.findMany.mock.calls[0][0].where;
      expect(where).toEqual(expect.objectContaining({ schoolId: 'school-1', deletedAt: null, userRoles: { some: { role: { name: { in: ['servant', 'group_leader', 'level_leader', 'priest'] } } } } }));
      expect(JSON.stringify(where)).not.toContain('g1');
    });

    it('min 2 chars: shorter queries return [] without querying', async () => {
      await expect(service.searchRoster(school, 'a')).resolves.toEqual([]);
      await expect(service.searchRoster(school, '  a ')).resolves.toEqual([]);
      await expect(service.searchRoster(school, '')).resolves.toEqual([]);
      expect(prismaMock.user.findMany).not.toHaveBeenCalled();
    });

    it('caps results at 20', async () => {
      await service.searchRoster(school, 'ann');
      expect(prismaMock.user.findMany.mock.calls[0][0].take).toBe(20);
    });

    it('matches several words against first and last name', async () => {
      users.push(u('z', 'Mina', ['servant'], {}, { lastName: 'Zaki' }));
      const res = await service.searchRoster(school, 'mina zak');
      expect(res).toEqual([expect.objectContaining({ id: 'z', name: 'Mina Zaki' })]);
    });

    it('returns Arabic names so the picker can show them in an Arabic UI', async () => {
      users.push(u('ar', 'Mariam', ['servant'], {}, { firstNameAr: 'مريم', lastNameAr: 'جرجس' }));
      const res = await service.searchRoster(school, 'mari');
      expect(res).toEqual([
        { id: 'ar', name: 'Mariam X', firstName: 'Mariam', lastName: 'X', firstNameAr: 'مريم', lastNameAr: 'جرجس' },
      ]);
      const select = prismaMock.user.findMany.mock.calls[0][0].select;
      expect(select).toEqual(expect.objectContaining({ firstNameAr: true, lastNameAr: true }));
    });

    it('a repeated ?q=a&q=b (array) or an object does not throw: only a string is searched', async () => {
      await expect(service.searchRoster(school, ['ann', 'bob'] as any)).resolves.toEqual(expect.any(Array));
      await expect(service.searchRoster(school, { a: 'b' } as any)).resolves.toEqual([]);
      await expect(service.searchRoster(school, undefined as any)).resolves.toEqual([]);
    });

    it('caps the query at 100 characters', async () => {
      await service.searchRoster(school, 'a'.repeat(150));
      const where = prismaMock.user.findMany.mock.calls[0][0].where;
      expect(where.AND).toHaveLength(1);
      expect(where.AND[0].OR[0].firstName.contains).toHaveLength(100);
    });

    it('takes the school from the user lookup when the token has none', async () => {
      users.push(u('v', 'Viewer', ['servant'], {}));
      const res = await service.searchRoster({ id: 'v', roles: ['servant'] }, 'ann');
      expect(res.map((r) => r.id)).toEqual(['a', 'b', 'pr']);
    });
  });
});
