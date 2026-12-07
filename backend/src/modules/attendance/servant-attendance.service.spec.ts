import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { ServantAttendanceService } from './servant-attendance.service';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

describe('ServantAttendanceService', () => {
  let service: ServantAttendanceService;

  const prismaMock: any = {
    user: { findMany: jest.fn(), findUnique: jest.fn() },
    servantAttendanceRecord: { findMany: jest.fn(), upsert: jest.fn(), createMany: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    attendanceSession: { findUnique: jest.fn() },
    schoolGrade: { findMany: jest.fn() },
  };

  const auditMock = { log: jest.fn() };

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
    prismaMock.servantAttendanceRecord.createMany.mockResolvedValue({ count: 0 });
    prismaMock.attendanceSession.findUnique.mockResolvedValue({ ...session, type: 'class', status: 'completed' });
    const module = await Test.createTestingModule({
      providers: [
        ServantAttendanceService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: AuditService, useValue: auditMock },
        { provide: NotificationsService, useValue: {} },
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

    it('a level leader with no group assignment is not expected', async () => {
      prismaMock.user.findMany.mockResolvedValue([u('ll', 'Levi', { levelId: 'l1' })]);
      const roster = await service.getRoster(session);
      expect(roster).toEqual([expect.objectContaining({ servantId: 'll', expected: false })]);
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

    it('logAutoAbsent writes the AUTO_ABSENT audit entry', async () => {
      await service.logAutoAbsent(session, ['s2'], 'actor-1');
      expect(auditMock.log).toHaveBeenCalledWith(expect.objectContaining({
        schoolId: 'school-1', userId: 'actor-1', action: 'AUTO_ABSENT', entityType: 'servant_attendance', entityId: 'sess-1',
        newValues: expect.objectContaining({ servantIds: ['s2'], count: 1 }),
      }));
    });
  });
});
