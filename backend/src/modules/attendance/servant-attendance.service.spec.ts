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
    servantAttendanceRecord: { findMany: jest.fn(), upsert: jest.fn() },
    schoolGrade: { findMany: jest.fn() },
  };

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
    const module = await Test.createTestingModule({
      providers: [
        ServantAttendanceService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: AuditService, useValue: { log: jest.fn() } },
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
});
