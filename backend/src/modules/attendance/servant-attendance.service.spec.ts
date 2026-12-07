import { Test } from '@nestjs/testing';
import { BadRequestException, Logger } from '@nestjs/common';
import { ServantAttendanceService } from './servant-attendance.service';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

describe('ServantAttendanceService', () => {
  let service: ServantAttendanceService;

  const prismaMock: any = {
    user: { findMany: jest.fn(), findUnique: jest.fn() },
    servantAttendanceRecord: { findMany: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    attendanceSession: { findUnique: jest.fn() },
    schoolGrade: { findMany: jest.fn() },
    notification: { findMany: jest.fn() },
  };

  const auditMock = { log: jest.fn() };
  const notificationsMock = { createNotification: jest.fn() };

  const session = { id: 'sess-1', schoolId: 'school-1', groupId: 'g1', levelId: 'l1', gradeId: null, servantId: 'owner' };

  const u = (id: string, first: string, metadata: any = { groupId: 'g1' }) => ({
    id, firstName: first, lastName: 'X', firstNameAr: null, lastNameAr: null, metadata,
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    prismaMock.schoolGrade.findMany.mockResolvedValue([]);
    prismaMock.user.findUnique.mockResolvedValue({ metadata: {} });
    prismaMock.servantAttendanceRecord.findMany.mockResolvedValue([]);
    prismaMock.servantAttendanceRecord.upsert.mockImplementation((args: any) => ({ op: 'upsert', args }));
    prismaMock.servantAttendanceRecord.deleteMany.mockImplementation((args: any) => ({ op: 'deleteMany', args }));
    prismaMock.servantAttendanceRecord.createMany.mockResolvedValue({ count: 0 });
    prismaMock.attendanceSession.findUnique.mockResolvedValue({ ...session, type: 'class', status: 'completed' });
    prismaMock.notification.findMany.mockResolvedValue([]);
    notificationsMock.createNotification.mockResolvedValue({ id: 'n' });
    const module = await Test.createTestingModule({
      providers: [
        ServantAttendanceService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: AuditService, useValue: auditMock },
        { provide: NotificationsService, useValue: notificationsMock },
      ],
    }).compile();
    service = module.get(ServantAttendanceService);
  });

  describe('getRoster', () => {
    it('lists expected servants as unmarked, with existing records overlaid', async () => {
      // Candidate query returns both; the owner/record-holder lookup (filtered by id) returns nobody extra.
      prismaMock.user.findMany.mockImplementation(async ({ where }: any) => (where.id ? [] : [u('a', 'Anna'), u('b', 'Boula')]));
      prismaMock.servantAttendanceRecord.findMany.mockResolvedValue([
        { servantId: 'a', status: 'present', note: 'on time', autoMarked: false },
      ]);

      const roster = await service.getRoster(session);

      expect(roster).toEqual([
        expect.objectContaining({ servantId: 'a', status: 'present', note: 'on time', autoMarked: false, expected: true }),
        expect.objectContaining({ servantId: 'b', status: 'unmarked', note: null, autoMarked: false, expected: true }),
      ]);
    });

    it('excludes inactive and soft-deleted users', async () => {
      prismaMock.user.findMany.mockResolvedValue([]);
      await service.getRoster(session);
      const where = prismaMock.user.findMany.mock.calls[0][0].where;
      expect(where).toEqual(expect.objectContaining({ schoolId: 'school-1', isActive: true, deletedAt: null }));
    });

    it('includes the session owner and an ad-hoc recorded servant even if not expected', async () => {
      prismaMock.user.findMany.mockImplementation(async ({ where }: any) =>
        where.id
          ? [u('owner', 'Owner', { groupId: 'other-group' }), u('adhoc', 'Adhoc', { groupId: 'other-group' })]
          : [u('a', 'Anna')],
      );
      prismaMock.servantAttendanceRecord.findMany.mockResolvedValue([
        { servantId: 'adhoc', status: 'late', note: null, autoMarked: false },
      ]);

      const roster = await service.getRoster(session);

      const by = Object.fromEntries(roster.map((r) => [r.servantId, r]));
      expect(by.a.expected).toBe(true);
      expect(by.owner).toEqual(expect.objectContaining({ expected: false, status: 'unmarked' }));
      expect(by.adhoc).toEqual(expect.objectContaining({ expected: false, status: 'late' }));
      expect(roster.map((r) => r.firstName)).toEqual(['Adhoc', 'Anna', 'Owner']);
    });

    describe('extras (owner and record holders) only include users that can be saved', () => {
      type Fake = ReturnType<typeof u> & { schoolId: string; deletedAt: Date | null; roles: string[] };
      const fake = (id: string, first: string, roles: string[], deletedAt: Date | null = null): Fake => ({
        ...u(id, first, { groupId: 'other-group' }), schoolId: 'school-1', deletedAt, roles,
      });
      // Applies the extras query filters (id/school/deletedAt/role) to a pool of users.
      const poolMock = (pool: Fake[]) =>
        prismaMock.user.findMany.mockImplementation(async ({ where }: any) => {
          if (!where.id) return [];
          const allowed: string[] | undefined = where.userRoles?.some?.role?.name?.in;
          return pool.filter(
            (x) =>
              where.id.in.includes(x.id) &&
              x.schoolId === where.schoolId &&
              (where.deletedAt === undefined || x.deletedAt === where.deletedAt) &&
              (!allowed || x.roles.some((r) => allowed.includes(r))),
          );
        });

      it('omits an owner without a servant or priest role (e.g. an admin)', async () => {
        poolMock([fake('owner', 'Admin', ['admin'])]);
        const roster = await service.getRoster(session);
        expect(roster.map((r) => r.servantId)).not.toContain('owner');
      });

      it('omits a soft-deleted owner', async () => {
        poolMock([fake('owner', 'Gone', ['servant'], new Date())]);
        const roster = await service.getRoster(session);
        expect(roster.map((r) => r.servantId)).not.toContain('owner');
      });

      it('keeps a record holder with a recordable role who is not expected', async () => {
        poolMock([fake('owner', 'Admin', ['admin']), fake('priest1', 'Priest', ['priest'])]);
        prismaMock.servantAttendanceRecord.findMany.mockResolvedValue([
          { servantId: 'priest1', status: 'excused', note: 'away', autoMarked: false },
        ]);
        const roster = await service.getRoster(session);
        expect(roster).toEqual([
          expect.objectContaining({ servantId: 'priest1', status: 'excused', note: 'away', expected: false }),
        ]);
      });

      it('scopes the extras lookup to the school, non-deleted users and recordable roles', async () => {
        poolMock([]);
        await service.getRoster(session);
        const where = prismaMock.user.findMany.mock.calls.map((c: any) => c[0].where).find((w: any) => w.id);
        expect(where).toEqual(
          expect.objectContaining({
            schoolId: 'school-1',
            deletedAt: null,
            userRoles: { some: { role: { name: { in: ['servant', 'group_leader', 'level_leader', 'priest'] } } } },
          }),
        );
      });
    });

    it('a level leader with no group assignment is not listed (never expected)', async () => {
      prismaMock.user.findMany.mockImplementation(async ({ where }: any) => (where.id ? [] : [u('ll', 'Levi', { levelId: 'l1' })]));
      const roster = await service.getRoster(session);
      expect(roster).toEqual([]);
    });

    describe('lists only expected servants (plus the owner and record holders)', () => {
      const withGender = (id: string, first: string, meta: any) => u(id, first, meta);
      const pool = [
        withGender('ok1', 'Okay', { groupId: 'g1', levelId: 'l1' }),
        withGender('ok2', 'Both', { groupId: 'g1', teachingGender: 'both' }),
        withGender('unassigned', 'Nogroup', {}),
        withGender('otherLevel', 'Lvl', { groupId: 'g1', levelId: 'l2' }),
        withGender('otherGender', 'Gen', { groupId: 'g1', teachingGender: 'female' }),
        withGender('otherGroup', 'Grp', { groupId: 'g2' }),
        withGender('leader', 'Lead', { levelId: 'l1' }),
      ];
      const arrange = (extras: any[] = []) => {
        prismaMock.user.findMany.mockImplementation(async ({ where }: any) =>
          where.id ? extras.filter((x) => where.id.in.includes(x.id)) : pool,
        );
        prismaMock.user.findUnique.mockResolvedValue({ metadata: { teachingGender: 'male' } });
      };

      it('contains exactly the servants matching group, level, grade and gender', async () => {
        arrange();
        const roster = await service.getRoster(session);
        expect(roster.map((r) => r.servantId).sort()).toEqual(['ok1', 'ok2']);
        expect(roster.every((r) => r.expected)).toBe(true);
      });

      it('still lists the owner and a record holder who are not expected, as expected:false', async () => {
        arrange([withGender('owner', 'Owner', { groupId: 'g2' })]);
        pool.push(withGender('holder', 'Holder', { groupId: 'g2' }));
        prismaMock.servantAttendanceRecord.findMany.mockResolvedValue([
          { servantId: 'holder', status: 'late', note: null, autoMarked: false },
        ]);
        prismaMock.user.findMany.mockImplementation(async ({ where }: any) =>
          where.id ? [withGender('owner', 'Owner', { groupId: 'g2' }), withGender('holder', 'Holder', { groupId: 'g2' })].filter((x) => where.id.in.includes(x.id)) : pool,
        );
        try {
          const roster = await service.getRoster(session);
          const by = Object.fromEntries(roster.map((r) => [r.servantId, r]));
          expect(Object.keys(by).sort()).toEqual(['holder', 'ok1', 'ok2', 'owner']);
          expect(by.owner).toEqual(expect.objectContaining({ expected: false, status: 'unmarked' }));
          expect(by.holder).toEqual(expect.objectContaining({ expected: false, status: 'late' }));
        } finally {
          pool.pop();
        }
      });

      it('a non-expected servant who holds no record is not in the roster', async () => {
        arrange();
        const roster = await service.getRoster(session);
        const ids = roster.map((r) => r.servantId);
        for (const id of ['unassigned', 'otherLevel', 'otherGender', 'otherGroup', 'leader']) expect(ids).not.toContain(id);
      });
    });
  });

  describe('buildUpserts', () => {
    const role = (name: string) => [{ role: { name } }];

    it('rejects a servantId from another school', async () => {
      prismaMock.user.findMany.mockResolvedValue([{ id: 's1', schoolId: 'other', userRoles: role('servant') }]);
      await expect(
        service.buildUpserts(session, [{ servantId: 's1', status: 'present' }], 'rec'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prismaMock.servantAttendanceRecord.upsert).not.toHaveBeenCalled();
    });

    it('rejects a user without a servant or priest role', async () => {
      prismaMock.user.findMany.mockResolvedValue([{ id: 's1', schoolId: 'school-1', userRoles: role('admin') }]);
      await expect(
        service.buildUpserts(session, [{ servantId: 's1', status: 'present' }], 'rec'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects an unknown servantId', async () => {
      prismaMock.user.findMany.mockResolvedValue([]);
      await expect(
        service.buildUpserts(session, [{ servantId: 'ghost', status: 'present' }], 'rec'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('accepts a priest added ad hoc', async () => {
      prismaMock.user.findMany.mockResolvedValue([{ id: 'p1', schoolId: 'school-1', userRoles: role('priest') }]);
      const ops = await service.buildUpserts(session, [{ servantId: 'p1', status: 'present' }], 'rec');
      expect(ops).toHaveLength(1);
    });

    it('upsert update branch sets autoMarked false', async () => {
      prismaMock.user.findMany.mockResolvedValue([{ id: 's1', schoolId: 'school-1', userRoles: role('servant') }]);
      await service.buildUpserts(session, [{ servantId: 's1', status: 'absent', note: 'sick' }], 'rec');
      const args = prismaMock.servantAttendanceRecord.upsert.mock.calls[0][0];
      expect(args.where).toEqual({ attendanceSessionId_servantId: { attendanceSessionId: 'sess-1', servantId: 's1' } });
      expect(args.update).toEqual(
        expect.objectContaining({ status: 'absent', note: 'sick', autoMarked: false, recordedBy: 'rec', recordedAt: expect.any(Date) }),
      );
      expect(args.create).toEqual(
        expect.objectContaining({ attendanceSessionId: 'sess-1', servantId: 's1', status: 'absent', recordedBy: 'rec' }),
      );
    });

    describe("status 'unmarked' removes the saved record", () => {
      const ok = (id: string) => ({ id, schoolId: 'school-1', userRoles: role('servant') });

      it('deletes that servant\'s record for the session and never creates one', async () => {
        prismaMock.user.findMany.mockResolvedValue([ok('s1')]);
        const ops: any[] = await service.buildUpserts(session, [{ servantId: 's1', status: 'unmarked' }], 'rec');
        expect(ops).toEqual([{ op: 'deleteMany', args: { where: { attendanceSessionId: 'sess-1', servantId: { in: ['s1'] } } } }]);
        expect(prismaMock.servantAttendanceRecord.upsert).not.toHaveBeenCalled();
      });

      it('puts the deletes before the upserts, in one batch', async () => {
        prismaMock.user.findMany.mockResolvedValue([ok('s1'), ok('s2')]);
        const ops: any[] = await service.buildUpserts(
          session,
          [{ servantId: 's2', status: 'present' }, { servantId: 's1', status: 'unmarked' }],
          'rec',
        );
        expect(ops.map((o) => o.op)).toEqual(['deleteMany', 'upsert']);
        expect(ops[1].args.where.attendanceSessionId_servantId.servantId).toBe('s2');
      });

      it('skips an unknown servant id instead of failing the save', async () => {
        prismaMock.user.findMany.mockResolvedValue([ok('s2')]);
        const ops: any[] = await service.buildUpserts(
          session,
          [{ servantId: 'ghost', status: 'unmarked' }, { servantId: 's2', status: 'present' }],
          'rec',
        );
        expect(ops.map((o) => o.op)).toEqual(['upsert']);
        expect(prismaMock.servantAttendanceRecord.deleteMany).not.toHaveBeenCalled();
      });

      it('skips a servant from another school or without a recordable role', async () => {
        prismaMock.user.findMany.mockResolvedValue([
          { id: 'f', schoolId: 'other', userRoles: role('servant') },
          { id: 'a', schoolId: 'school-1', userRoles: role('admin') },
        ]);
        await expect(
          service.buildUpserts(session, [{ servantId: 'f', status: 'unmarked' }, { servantId: 'a', status: 'unmarked' }], 'rec'),
        ).resolves.toEqual([]);
        expect(prismaMock.servantAttendanceRecord.deleteMany).not.toHaveBeenCalled();
      });

      it('still rejects an invalid servant that is being marked present', async () => {
        prismaMock.user.findMany.mockResolvedValue([ok('s1')]);
        await expect(
          service.buildUpserts(session, [{ servantId: 's1', status: 'unmarked' }, { servantId: 'ghost', status: 'present' }], 'rec'),
        ).rejects.toBeInstanceOf(BadRequestException);
      });
    });

    it('returns no operations for an empty list without querying', async () => {
      expect(await service.buildUpserts(session, [], 'rec')).toEqual([]);
      expect(prismaMock.user.findMany).not.toHaveBeenCalled();
    });
  });

  describe('finalizeServants', () => {
    const entry = (servantId: string, status: string, expected: boolean, autoMarked = false) => ({
      servantId, firstName: servantId, lastName: 'X', firstNameAr: null, lastNameAr: null,
      status, note: null, autoMarked, expected,
    });
    const rosterIs = (...entries: any[]) => jest.spyOn(service, 'getRoster').mockResolvedValue(entries as any);

    it('marks expected unmarked servants absent with autoMarked', async () => {
      rosterIs(entry('s1', 'present', true), entry('s2', 'unmarked', true), entry('s3', 'unmarked', false));

      const result = await service.finalizeServants('sess-1', 'actor-1');

      expect(prismaMock.servantAttendanceRecord.createMany).toHaveBeenCalledTimes(1);
      const args = prismaMock.servantAttendanceRecord.createMany.mock.calls[0][0];
      expect(args.skipDuplicates).toBe(true);
      expect(args.data).toHaveLength(1);
      expect(args.data[0]).toEqual(
        expect.objectContaining({ attendanceSessionId: 'sess-1', servantId: 's2', status: 'absent', autoMarked: true, recordedBy: 'actor-1' }),
      );
      expect(result).toEqual({ autoAbsentIds: ['s2'] });
    });

    it('is idempotent', async () => {
      rosterIs(entry('s1', 'present', true), entry('s2', 'absent', true, true));

      const result = await service.finalizeServants('sess-1', 'actor-1');

      expect(prismaMock.servantAttendanceRecord.createMany).not.toHaveBeenCalled();
      expect(result).toEqual({ autoAbsentIds: [] });
    });

    it('re-finalize after Re-open keeps a servant who was edited from auto-absent to present', async () => {
      rosterIs(entry('s1', 'present', true, false));

      const result = await service.finalizeServants('sess-1', 'actor-1');

      expect(prismaMock.servantAttendanceRecord.createMany).not.toHaveBeenCalled();
      expect(prismaMock.servantAttendanceRecord.update).not.toHaveBeenCalled();
      expect(prismaMock.servantAttendanceRecord.upsert).not.toHaveBeenCalled();
      expect(result.autoAbsentIds).toEqual([]);
    });

    it('never overwrites a manually marked servant', async () => {
      rosterIs(entry('s1', 'excused', true), entry('s2', 'late', true), entry('s3', 'unmarked', true));

      await service.finalizeServants('sess-1', 'actor-1');

      const data = prismaMock.servantAttendanceRecord.createMany.mock.calls[0][0].data;
      expect(data.map((d: any) => d.servantId)).toEqual(['s3']);
      expect(prismaMock.servantAttendanceRecord.update).not.toHaveBeenCalled();
      expect(prismaMock.servantAttendanceRecord.updateMany).not.toHaveBeenCalled();
      expect(prismaMock.servantAttendanceRecord.upsert).not.toHaveBeenCalled();
    });

    it('skips an inactive servant', async () => {
      // The roster only lists active, non-deleted users, so an inactive servant never reaches createMany.
      prismaMock.user.findMany.mockResolvedValue([]);

      const result = await service.finalizeServants('sess-1', 'actor-1');

      const where = prismaMock.user.findMany.mock.calls[0][0].where;
      expect(where).toEqual(expect.objectContaining({ isActive: true, deletedAt: null }));
      expect(prismaMock.servantAttendanceRecord.createMany).not.toHaveBeenCalled();
      expect(result.autoAbsentIds).toEqual([]);
    });

    it('writes an audit entry', async () => {
      rosterIs(entry('s2', 'unmarked', true), entry('s4', 'unmarked', true));

      await service.finalizeServants('sess-1', 'actor-1');

      expect(auditMock.log).toHaveBeenCalledWith(
        expect.objectContaining({
          schoolId: 'school-1',
          userId: 'actor-1',
          action: 'AUTO_ABSENT',
          entityType: 'servant_attendance',
          entityId: 'sess-1',
          newValues: expect.objectContaining({ servantIds: ['s2', 's4'] }),
        }),
      );
    });

    it('does not write an audit entry when nobody was auto-marked', async () => {
      rosterIs(entry('s1', 'present', true));
      await service.finalizeServants('sess-1', 'actor-1');
      expect(auditMock.log).not.toHaveBeenCalled();
    });

    it('does nothing for a session that is not a class', async () => {
      prismaMock.attendanceSession.findUnique.mockResolvedValue({ ...session, type: 'liturgy' });
      const spy = rosterIs(entry('s2', 'unmarked', true));

      const result = await service.finalizeServants('sess-1', 'actor-1');

      expect(spy).not.toHaveBeenCalled();
      expect(prismaMock.servantAttendanceRecord.createMany).not.toHaveBeenCalled();
      expect(result.autoAbsentIds).toEqual([]);
    });
  });

  describe('buildFinalizeOps', () => {
    const entry = (servantId: string, status: string, expected: boolean) => ({
      servantId, firstName: servantId, lastName: 'X', firstNameAr: null, lastNameAr: null,
      status, note: null, autoMarked: false, expected,
    });

    it('returns one createMany op for expected unmarked servants, without running it', async () => {
      jest.spyOn(service, 'getRoster').mockResolvedValue([
        entry('s1', 'present', true), entry('s2', 'unmarked', true), entry('s3', 'unmarked', false),
      ] as any);
      prismaMock.servantAttendanceRecord.createMany.mockReturnValue('create-op');

      const { ops, autoAbsentIds } = await service.buildFinalizeOps(session, [], 'actor-1');

      expect(ops).toEqual(['create-op']);
      expect(autoAbsentIds).toEqual(['s2']);
      const args = prismaMock.servantAttendanceRecord.createMany.mock.calls[0][0];
      expect(args.skipDuplicates).toBe(true);
      expect(args.data).toEqual([
        expect.objectContaining({ attendanceSessionId: 'sess-1', servantId: 's2', status: 'absent', autoMarked: true, recordedBy: 'actor-1' }),
      ]);
      expect(auditMock.log).not.toHaveBeenCalled();
    });

    it('excludes servants explicitly marked in the same request', async () => {
      jest.spyOn(service, 'getRoster').mockResolvedValue([entry('s1', 'unmarked', true), entry('s2', 'unmarked', true)] as any);

      const { autoAbsentIds } = await service.buildFinalizeOps(session, ['s1'], 'actor-1');

      expect(autoAbsentIds).toEqual(['s2']);
      expect(prismaMock.servantAttendanceRecord.createMany.mock.calls[0][0].data.map((d: any) => d.servantId)).toEqual(['s2']);
    });

    it('returns no ops when nothing is unmarked', async () => {
      jest.spyOn(service, 'getRoster').mockResolvedValue([entry('s1', 'present', true)] as any);
      const result = await service.buildFinalizeOps(session, [], 'actor-1');
      expect(result).toEqual({ ops: [], autoAbsentIds: [] });
      expect(prismaMock.servantAttendanceRecord.createMany).not.toHaveBeenCalled();
    });

    it('treats an expected servant listed as unmarked in this request as unmarked, even though the roster still shows a saved status', async () => {
      jest.spyOn(service, 'getRoster').mockResolvedValue([entry('s1', 'present', true), entry('s2', 'present', true)] as any);
      prismaMock.servantAttendanceRecord.createMany.mockReturnValue('create-op');

      const { ops, autoAbsentIds } = await service.buildFinalizeOps(session, [], 'actor-1', ['s1']);

      expect(ops).toEqual(['create-op']);
      expect(autoAbsentIds).toEqual(['s1']);
      expect(prismaMock.servantAttendanceRecord.createMany.mock.calls[0][0].data.map((d: any) => d.servantId)).toEqual(['s1']);
    });

    it('does not auto-absent a non-expected (added) servant who was un-marked', async () => {
      jest.spyOn(service, 'getRoster').mockResolvedValue([entry('s3', 'present', false)] as any);
      const result = await service.buildFinalizeOps(session, [], 'actor-1', ['s3']);
      expect(result).toEqual({ ops: [], autoAbsentIds: [] });
    });

    describe('un-mark then finalize, run in transaction order (deletes, upserts, auto-absent)', () => {
      const role = (name: string) => [{ role: { name } }];
      type Row = { status: string; autoMarked: boolean };
      let store: Map<string, Row>;

      beforeEach(() => {
        // Stateful fake: ops are thunks, run in array order like $transaction([...]).
        store = new Map<string, Row>([['s1', { status: 'present', autoMarked: false }], ['s3', { status: 'present', autoMarked: false }]]);
        const prm = prismaMock.servantAttendanceRecord;
        prm.deleteMany.mockImplementation((a: any) => () => { for (const id of a.where.servantId.in) store.delete(id); });
        prm.upsert.mockImplementation((a: any) => () => { store.set(a.where.attendanceSessionId_servantId.servantId, { status: a.update.status, autoMarked: false }); });
        prm.createMany.mockImplementation((a: any) => () => { for (const d of a.data) if (!store.has(d.servantId)) store.set(d.servantId, { status: d.status, autoMarked: d.autoMarked }); });
        prismaMock.user.findMany.mockResolvedValue([
          { id: 's1', schoolId: 'school-1', userRoles: role('servant') },
          { id: 's3', schoolId: 'school-1', userRoles: role('priest') },
        ]);
        jest.spyOn(service, 'getRoster').mockImplementation(async () => [
          ...[...store].map(([servantId, r]) => ({ ...entry(servantId, r.status, servantId === 's1'), autoMarked: r.autoMarked })),
          entry('s2', 'unmarked', true),
        ] as any);
      });

      const run = async (records: any[]) => {
        const upserts = await service.buildUpserts(session, records, 'actor-1');
        const unmarked = records.filter((r) => r.status === 'unmarked').map((r) => r.servantId);
        const explicit = records.filter((r) => r.status !== 'unmarked').map((r) => r.servantId);
        const fin = await service.buildFinalizeOps(session, explicit, 'actor-1', unmarked);
        for (const op of [...upserts, ...fin.ops] as any[]) op();
        return fin;
      };

      it('an expected servant un-marked at finalize ends up absent, autoMarked', async () => {
        const { autoAbsentIds } = await run([{ servantId: 's1', status: 'unmarked' }]);
        expect(autoAbsentIds).toEqual(expect.arrayContaining(['s1', 's2']));
        expect(store.get('s1')).toEqual({ status: 'absent', autoMarked: true });
      });

      it('an added (not expected) servant un-marked at finalize ends with no record', async () => {
        await run([{ servantId: 's3', status: 'unmarked' }]);
        expect(store.has('s3')).toBe(false);
      });
    });

    it('logAutoAbsent writes the AUTO_ABSENT audit entry', async () => {
      await service.logAutoAbsent(session, ['s2'], 'actor-1');
      expect(auditMock.log).toHaveBeenCalledWith(expect.objectContaining({
        schoolId: 'school-1', userId: 'actor-1', action: 'AUTO_ABSENT', entityType: 'servant_attendance', entityId: 'sess-1',
        newValues: expect.objectContaining({ servantIds: ['s2'], count: 1 }),
      }));
    });
  });
  describe('notifyAbsences', () => {
    const day = (n: number) => new Date(Date.UTC(2026, 10, n));
    const rec = (status: string, d: number) => ({ servantId: 'sv1', status, attendanceSession: { scheduledDate: day(d) } });
    const roleUser = (id: string, role: string, metadata: any = {}) => ({
      id, firstName: id, lastName: 'L', firstNameAr: null, lastNameAr: null, metadata, userRoles: [{ role: { name: role } }],
    });
    const servant = { ...u('sv1', 'Sami', { groupId: 'g1', levelId: 'l1' }), firstNameAr: 'سامي', lastNameAr: 'علي' };

    /** The session record (absent), the servant's history, the servant row and the recipient candidates. */
    function arrange(opts: { history?: any[]; sessionRecords?: any[]; candidates?: any[]; servants?: any[] } = {}) {
      const history = opts.history ?? [rec('absent', 20), rec('absent', 13), rec('present', 6)];
      prismaMock.servantAttendanceRecord.findMany.mockImplementation(async ({ where }: any) => {
        if (where.attendanceSessionId) return opts.sessionRecords ?? [{ servantId: 'sv1', status: 'absent', autoMarked: false }];
        return history;
      });
      const candidates = opts.candidates ?? [
        roleUser('gl', 'group_leader', { groupId: 'g1' }),
        roleUser('ll', 'level_leader', { levelId: 'l1' }),
        roleUser('pr', 'priest'),
      ];
      prismaMock.user.findMany.mockImplementation(async ({ where }: any) => (where.id ? opts.servants ?? [servant] : candidates));
    }

    it('notifies group leader, level leader and priest when streak reaches 2', async () => {
      arrange();

      await service.notifyAbsences('sess-1');

      const calls = notificationsMock.createNotification.mock.calls.map((c) => c[0]);
      expect(calls).toHaveLength(3);
      expect(calls.map((c) => c.userId).sort()).toEqual(['gl', 'll', 'pr']);
      for (const c of calls) {
        expect(c).toEqual(expect.objectContaining({
          schoolId: 'school-1', type: 'servant_absence', referenceType: 'servant', referenceId: 'sv1:sess-1',
        }));
        expect(c.body).toBe('Sami X has missed the last 2 classes.');
        expect(c.linkPath).toBe('/dashboard/attendance/insights?tab=servants');
        expect(c.bodyAr).toContain('سامي علي');
        expect(c.title).toBeTruthy();
        expect(c.titleAr).toBeTruthy();
        expect(c.body.length).toBeLessThan(500);
      }
    });

    it('only counts records on completed, non-deleted class sessions', async () => {
      arrange();
      await service.notifyAbsences('sess-1');
      const where = prismaMock.servantAttendanceRecord.findMany.mock.calls
        .map((c) => c[0].where)
        .find((w: any) => w.servantId);
      expect(where.attendanceSession).toEqual(
        expect.objectContaining({ status: 'completed', deletedAt: null, AND: [expect.objectContaining({ type: 'class' })] }),
      );
    });

    it('no notification at streak 1', async () => {
      arrange({ history: [rec('absent', 20), rec('present', 13)] });
      await service.notifyAbsences('sess-1');
      expect(notificationsMock.createNotification).not.toHaveBeenCalled();
    });

    it('counts autoMarked absences like manual ones', async () => {
      arrange({ sessionRecords: [{ servantId: 'sv1', status: 'absent', autoMarked: true }] });
      await service.notifyAbsences('sess-1');
      expect(notificationsMock.createNotification).toHaveBeenCalledTimes(3);
    });

    it('does nothing for servants who are not absent in this session', async () => {
      arrange({ sessionRecords: [] });
      await service.notifyAbsences('sess-1');
      expect(notificationsMock.createNotification).not.toHaveBeenCalled();
    });

    it('does nothing for a non-class session', async () => {
      prismaMock.attendanceSession.findUnique.mockResolvedValue({ ...session, type: 'liturgy' });
      arrange();
      await service.notifyAbsences('sess-1');
      expect(notificationsMock.createNotification).not.toHaveBeenCalled();
    });

    it("recipients come from the servant's assignment, not the session", async () => {
      // The session is for g1/l1, but the substitute's own assignment is g9/l9.
      const sub = { ...u('sv1', 'Sami', { groupId: 'g9', levelId: 'l9' }) };
      arrange({
        servants: [sub],
        candidates: [
          roleUser('gl-session', 'group_leader', { groupId: 'g1' }),
          roleUser('gl-own', 'group_leader', { groupId: 'g9' }),
          roleUser('ll-session', 'level_leader', { levelId: 'l1' }),
          roleUser('ll-own', 'level_leader', { levelId: 'l9' }),
        ],
      });

      await service.notifyAbsences('sess-1');

      expect(notificationsMock.createNotification.mock.calls.map((c) => c[0].userId).sort()).toEqual(['gl-own', 'll-own']);
    });

    it('resolves a group leader assigned by grade through the servant group set', async () => {
      prismaMock.schoolGrade.findMany.mockResolvedValue([{ groupId: 'g1' }]);
      arrange({ candidates: [roleUser('gl-grade', 'group_leader', { gradeId: 'gr1' })] });
      await service.notifyAbsences('sess-1');
      expect(notificationsMock.createNotification.mock.calls.map((c) => c[0].userId)).toEqual(['gl-grade']);
    });

    it('never notifies the servant themselves', async () => {
      arrange({ candidates: [roleUser('sv1', 'group_leader', { groupId: 'g1' }), roleUser('pr', 'priest')] });
      await service.notifyAbsences('sess-1');
      expect(notificationsMock.createNotification.mock.calls.map((c) => c[0].userId)).toEqual(['pr']);
    });

    it('skips a recipient notified for this servant within 7 days', async () => {
      arrange();
      prismaMock.notification.findMany.mockResolvedValue([{ userId: 'gl' }]);

      await service.notifyAbsences('sess-1');

      expect(notificationsMock.createNotification.mock.calls.map((c) => c[0].userId).sort()).toEqual(['ll', 'pr']);
      const where = prismaMock.notification.findMany.mock.calls[0][0].where;
      expect(where).toEqual(expect.objectContaining({
        schoolId: 'school-1', type: 'servant_absence', referenceType: 'servant', referenceId: { startsWith: 'sv1:' },
      }));
      const since: Date = where.createdAt.gte;
      expect(Date.now() - since.getTime()).toBeGreaterThan(7 * 24 * 3600 * 1000 - 60_000);
      expect(Date.now() - since.getTime()).toBeLessThan(7 * 24 * 3600 * 1000 + 60_000);
    });

    it('sends nothing and does not throw when no leaders or priests exist', async () => {
      arrange({ candidates: [] });
      await expect(service.notifyAbsences('sess-1')).resolves.toBeUndefined();
      expect(notificationsMock.createNotification).not.toHaveBeenCalled();
    });

    it('a failing createNotification does not stop other recipients', async () => {
      arrange();
      notificationsMock.createNotification
        .mockRejectedValueOnce(new Error('unique violation'))
        .mockResolvedValue({ id: 'n' });

      await expect(service.notifyAbsences('sess-1')).resolves.toBeUndefined();

      expect(notificationsMock.createNotification).toHaveBeenCalledTimes(3);
    });

    it('never throws, even when a query fails', async () => {
      prismaMock.attendanceSession.findUnique.mockRejectedValue(new Error('db down'));
      await expect(service.notifyAbsences('sess-1')).resolves.toBeUndefined();
    });

    describe('failures are logged, not swallowed', () => {
      let warn: jest.SpyInstance;
      beforeEach(() => { warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); });
      afterEach(() => warn.mockRestore());

      it('warns when the whole run fails', async () => {
        prismaMock.attendanceSession.findUnique.mockRejectedValue(new Error('db down'));
        await service.notifyAbsences('sess-1');
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
      });

      it('warns when one recipient fails and still notifies the others', async () => {
        arrange();
        notificationsMock.createNotification.mockRejectedValueOnce(new Error('insert failed')).mockResolvedValue({ id: 'n' });
        await service.notifyAbsences('sess-1');
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('insert failed'));
        expect(notificationsMock.createNotification).toHaveBeenCalledTimes(3);
      });

      it('warns when one servant fails and still handles the next', async () => {
        arrange({ sessionRecords: [{ servantId: 'sv1', status: 'absent' }, { servantId: 'sv2', status: 'absent' }] });
        const sv2 = { ...u('sv2', 'Mina', { groupId: 'g1', levelId: 'l1' }) };
        prismaMock.user.findMany.mockImplementation(async ({ where }: any) =>
          where.id ? [servant, sv2] : [roleUser('pr', 'priest')]);
        prismaMock.servantAttendanceRecord.findMany.mockImplementation(async ({ where }: any) =>
          where.attendanceSessionId
            ? [{ servantId: 'sv1', status: 'absent' }, { servantId: 'sv2', status: 'absent' }]
            : ['sv1', 'sv2'].flatMap((id) => [
                { servantId: id, status: 'absent', attendanceSession: { scheduledDate: day(20) } },
                { servantId: id, status: 'absent', attendanceSession: { scheduledDate: day(13) } },
              ]));
        notificationsMock.createNotification.mockRejectedValueOnce(new Error('first one fails')).mockResolvedValue({ id: 'n' });
        await service.notifyAbsences('sess-1');
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('first one fails'));
        expect(notificationsMock.createNotification).toHaveBeenCalledTimes(2);
      });
    });

    it.each([
      [2, 'آخر حصتين'],
      [3, 'آخر 3 حصص'],
      [10, 'آخر 10 حصص'],
      [11, 'آخر 11 حصة'],
    ])('Arabic body for a streak of %i uses correct agreement (%s)', async (streak, phrase) => {
      const history = Array.from({ length: streak }, (_, i) => rec('absent', 28 - i));
      arrange({ history, candidates: [roleUser('pr', 'priest')] });
      await service.notifyAbsences('sess-1');
      const body = notificationsMock.createNotification.mock.calls[0][0].bodyAr;
      expect(body).toBe(`سامي علي لم يحضر ${phrase}.`);
      expect(body).not.toContain('فصول');
    });
  });
});
