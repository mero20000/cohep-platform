import { Test, TestingModule } from '@nestjs/testing';
import { ServantsService } from './servants.service';
import { PrismaService } from '../../database/prisma.service';
import { GamificationService } from '../gamification/gamification.service';
import { StudentNotificationsService } from '../student-notifications/student-notifications.service';
import { NotificationsService } from '../notifications/notifications.service';

describe('ServantsService.listServants', () => {
  let service: ServantsService;
  let prisma: any;

  const S = (over = {}) => ({
    id: 'u1', firstName: 'John', lastName: 'Doe', firstNameAr: 'جون', lastNameAr: 'دو',
    email: 'j@x.com', phone: '+20123456789', avatarUrl: null, isActive: true,
    lastLoginAt: null, schoolId: 'school-1', deletedAt: null,
    userRoles: [{ role: { id: 'r1', name: 'servant', displayName: 'Servant' } }],
    metadata: null,
    ...over,
  });

  const prismaMock = {
    user: { findMany: jest.fn() },
    // listServants enriches the filtered results with group/level display
    // names.
    group: { findMany: jest.fn() },
    level: { findMany: jest.fn() },
    // One query feeds every listed servant's attendance rate.
    servantAttendanceRecord: { findMany: jest.fn() },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ServantsService,
        { provide: StudentNotificationsService, useValue: { notify: jest.fn(), notifyOrRefresh: jest.fn() } },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: PrismaService, useValue: prismaMock },
        { provide: GamificationService, useValue: { addXp: jest.fn(), awardBadge: jest.fn() } },
      ],
    }).compile();
    service = module.get<ServantsService>(ServantsService);
    prisma = module.get(PrismaService);
    jest.clearAllMocks();
    prisma.group.findMany.mockResolvedValue([]);
    prisma.level.findMany.mockResolvedValue([]);
    prisma.servantAttendanceRecord.findMany.mockResolvedValue([]);
  });

  const staff = { id: 'staff-1', schoolId: 'school-1', roles: ['admin'] };
  const superAdmin = { id: 'sa-1', schoolId: 'school-1', roles: ['super_admin'] };

  it('returns only servant-role users, excluding deleted', async () => {
    prisma.user.findMany.mockResolvedValue([
      S(),
      S({ id: 'u2', userRoles: [{ role: { id: 'r2', name: 'group_leader', displayName: 'Group Leader' } }] }),
      S({ id: 'u3', userRoles: [{ role: { id: 'r3', name: 'servant', displayName: 'Servant' } }], deletedAt: new Date() }),
    ]);

    const result = await service.listServants(staff, {});

    expect(result).toHaveLength(2);
    expect(result.map(r => r.id)).toEqual(['u1', 'u2']);
    expect(result[0].userRoles[0].role.name).toBe('servant');
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ schoolId: 'school-1' }) }),
    );
    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ deletedAt: null }) }),
    );
  });

  it('excludes the caller only when excludeSelf is set', async () => {
    prisma.user.findMany.mockResolvedValue([
      S({ id: 'staff-1' }),
      S({ id: 'u2' }),
    ]);

    const withSelf = await service.listServants(staff, {});
    expect(withSelf.map(r => r.id)).toEqual(['staff-1', 'u2']);

    const withoutSelf = await service.listServants(staff, { excludeSelf: true });
    expect(withoutSelf.map(r => r.id)).toEqual(['u2']);
  });

  it('super_admin is not school-scoped', async () => {
    prisma.user.findMany.mockResolvedValue([S()]);
    await service.listServants(superAdmin, {});
    const arg = prisma.user.findMany.mock.calls[0][0];
    expect(arg.where.schoolId).toBeUndefined();
  });

  it('filters by search across name and email', async () => {
    prisma.user.findMany.mockResolvedValue([S()]);
    await service.listServants(staff, { search: 'joh' });
    const arg = prisma.user.findMany.mock.calls[0][0];
    expect(arg.where.AND).toHaveLength(1);
    expect(arg.where.AND[0].OR).toEqual(expect.arrayContaining([
      { email: { contains: 'joh', mode: 'insensitive' } },
    ]));
  });

  it('matches full "first last" names and phone numbers', async () => {
    prisma.user.findMany.mockResolvedValue([S()]);
    await service.listServants(staff, { search: 'John Smith' });
    const names = prisma.user.findMany.mock.calls[0][0].where.AND;
    expect(names).toHaveLength(2);
    expect(names[0].OR).toContainEqual({ firstName: { contains: 'John', mode: 'insensitive' } });
    expect(names[1].OR).toContainEqual({ lastName: { contains: 'Smith', mode: 'insensitive' } });

    prisma.user.findMany.mockClear();
    await service.listServants(staff, { search: '01001234567' });
    const phone = prisma.user.findMany.mock.calls[0][0].where.AND;
    expect(phone[0].OR).toContainEqual({ phone: { contains: '01001234567' } });
  });

  it('filters by role, levelId, groupId, teachingSubject', async () => {
    prisma.user.findMany.mockResolvedValue([S()]);
    const rows = [
      S({ id: 'a', userRoles: [{ role: { name: 'servant' } }] }),
      S({ id: 'b', userRoles: [{ role: { name: 'group_leader' } }], metadata: { levelId: 'L1', groupId: 'G1', teachingSubjects: ['coptic_hymns'] } }),
      S({ id: 'c', userRoles: [{ role: { name: 'level_leader' } }] }),
    ];
    prisma.user.findMany.mockResolvedValue(rows);

    const out = await service.listServants(staff, { role: 'group_leader', levelId: 'L1', groupId: 'G1', teachingSubject: 'coptic_hymns' });

    expect(out.map(r => r.id)).toEqual(['b']);
  });

  describe('attendanceRate', () => {
    const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 3600 * 1000);

    it('attendanceRate is computed from completed-session servant records', async () => {
      prisma.user.findMany.mockResolvedValue([S({ id: 'u1' }), S({ id: 'u2' })]);
      prisma.servantAttendanceRecord.findMany.mockResolvedValue([
        { servantId: 'u1', status: 'present', attendanceSession: { scheduledDate: daysAgo(14) } },
        { servantId: 'u1', status: 'absent', attendanceSession: { scheduledDate: daysAgo(7) } },
      ]);

      const result = await service.listServants(staff, {});

      expect(result.find(r => r.id === 'u1')!.attendanceRate).toBe(50);
      expect(result.find(r => r.id === 'u2')!.attendanceRate).toBeNull();
    });

    describe('who sees whose rate', () => {
      const withRates = () => {
        prisma.user.findMany.mockResolvedValue([S({ id: 'me' }), S({ id: 'peer' })]);
        prisma.servantAttendanceRecord.findMany.mockResolvedValue([
          { servantId: 'me', status: 'present', attendanceSession: { scheduledDate: daysAgo(7) } },
          { servantId: 'peer', status: 'absent', attendanceSession: { scheduledDate: daysAgo(7) } },
        ]);
      };

      it('a plain servant sees their own rate and null for peers', async () => {
        withRates();
        const result = await service.listServants({ id: 'me', schoolId: 'school-1', roles: ['servant'] }, {});
        expect(result.find(r => r.id === 'me')!.attendanceRate).toBe(100);
        expect(result.find(r => r.id === 'peer')!.attendanceRate).toBeNull();
      });

      it.each(['admin', 'super_admin', 'principal', 'priest', 'group_leader', 'level_leader'])('%s sees every rate', async (role) => {
        withRates();
        const result = await service.listServants({ id: 'someone', schoolId: 'school-1', roles: [role] }, {});
        expect(result.find(r => r.id === 'me')!.attendanceRate).toBe(100);
        expect(result.find(r => r.id === 'peer')!.attendanceRate).toBe(0);
      });
    });

    it('reads records with one school-scoped query limited to completed, non-deleted class sessions', async () => {
      prisma.user.findMany.mockResolvedValue([S({ id: 'u1' }), S({ id: 'u2' }), S({ id: 'u3' })]);

      await service.listServants(staff, {});

      expect(prisma.servantAttendanceRecord.findMany).toHaveBeenCalledTimes(1);
      const arg = prisma.servantAttendanceRecord.findMany.mock.calls[0][0];
      expect(arg.where.servantId).toEqual({ in: ['u1', 'u2', 'u3'] });
      expect(arg.where.attendanceSession).toEqual(expect.objectContaining({
        schoolId: 'school-1',
        status: 'completed',
        deletedAt: null,
        AND: [expect.objectContaining({ type: 'class' })],
      }));
    });

    it('ignores records older than the rate window and excused records', async () => {
      prisma.user.findMany.mockResolvedValue([S({ id: 'u1' }), S({ id: 'u2' })]);
      prisma.servantAttendanceRecord.findMany.mockResolvedValue([
        { servantId: 'u1', status: 'absent', attendanceSession: { scheduledDate: daysAgo(200) } },
        { servantId: 'u2', status: 'excused', attendanceSession: { scheduledDate: daysAgo(7) } },
      ]);

      const result = await service.listServants(staff, {});

      expect(result.map(r => r.attendanceRate)).toEqual([null, null]);
    });

    it('does not query records when no servants are listed', async () => {
      prisma.user.findMany.mockResolvedValue([]);

      expect(await service.listServants(staff, {})).toEqual([]);
      expect(prisma.servantAttendanceRecord.findMany).not.toHaveBeenCalled();
    });
  });
});

describe('getGroupMates', () => {
  let service: ServantsService;
  let prisma: any;

  beforeEach(async () => {
    const prismaMock = {
      user: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
    };
    const module = await Test.createTestingModule({
      providers: [
        ServantsService,
        { provide: StudentNotificationsService, useValue: { notify: jest.fn(), notifyOrRefresh: jest.fn() } },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: PrismaService, useValue: prismaMock },
        { provide: GamificationService, useValue: { addXp: jest.fn(), awardBadge: jest.fn() } },
      ],
    }).compile();
    service = module.get<ServantsService>(ServantsService);
    prisma = module.get(PrismaService);
    jest.clearAllMocks();
  });

  it('returns [] when the caller has no metadata.groupId', async () => {
    prisma.user.findUnique.mockResolvedValue({ metadata: {}, schoolId: 'school-1' });
    const result = await service.getGroupMates('me');
    expect(result).toEqual([]);
  });

  it('returns only servants sharing the same groupId, excluding self', async () => {
    prisma.user.findUnique.mockResolvedValue({ metadata: { groupId: 'g1' }, schoolId: 'school-1' });
    prisma.user.findMany.mockResolvedValue([
      { id: 'a', firstName: 'A', lastName: 'B', firstNameAr: null, lastNameAr: null, avatarUrl: null, phone: '+1', metadata: { groupId: 'g1' } },
      { id: 'b', firstName: 'C', lastName: 'D', firstNameAr: null, lastNameAr: null, avatarUrl: null, phone: null, metadata: { groupId: 'g2' } },
    ]);
    const result = await service.getGroupMates('me');
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('a');
  });

  it('scopes the findMany to the caller school and never selects passwordHash', async () => {
    prisma.user.findUnique.mockResolvedValue({ metadata: { groupId: 'g1' }, schoolId: 'school-1' });
    prisma.user.findMany.mockResolvedValue([
      { id: 'a', firstName: 'A', lastName: 'B', firstNameAr: null, lastNameAr: null, avatarUrl: null, phone: '+1', metadata: { groupId: 'g1' } },
    ]);
    await service.getGroupMates('me');

    const findManyArgs = prisma.user.findMany.mock.calls[0][0];
    expect(findManyArgs.where.schoolId).toBe('school-1');
    expect(findManyArgs.where.id).toEqual({ not: 'me' });
    expect(findManyArgs.where.deletedAt).toBeNull();
    expect(findManyArgs.where.userRoles).toEqual({
      some: { role: { name: { in: ['servant', 'group_leader', 'level_leader'] } } },
    });
    expect(findManyArgs.select).toEqual({
      id: true, firstName: true, lastName: true,
      firstNameAr: true, lastNameAr: true, avatarUrl: true, phone: true,
      metadata: true,
    });
    expect(findManyArgs.select.passwordHash).toBeUndefined();

    const findUniqueArgs = prisma.user.findUnique.mock.calls[0][0];
    expect(findUniqueArgs.select.schoolId).toBe(true);
  });
});

describe('getServantProfile', () => {
  let service: ServantsService;
  let prisma: any;

  const mockUser = {
    id: 'servant-1',
    firstName: 'John',
    lastName: 'Doe',
    schoolId: 'school-1',
    deletedAt: null,
    avatarUrl: null,
    createdAt: new Date('2021-06-01T00:00:00.000Z'),
    userRoles: [{ role: { name: 'servant' } }],
    servantProfile: {
      yearsOfService: 5,
      totalStudents: 50,
      totalSessions: 100,
      totalHymns: 25,
      totalReviews: 10,
      currentLevelName: 'Level 1',
      currentGroupName: 'Group A',
      lastCalculatedAt: new Date('2026-01-01'),
    },
    metadata: { teachingSubjects: ['coptic_hymns'] },
  };

  const mockViewerSameSchool = {
    id: 'viewer-1',
    schoolId: 'school-1',
    userRoles: [{ role: { name: 'admin' } }],
  };

  const mockViewerDifferentSchool = {
    id: 'viewer-other',
    schoolId: 'school-2',
  };

  beforeEach(async () => {
    const prismaMock = {
      user: {
        findUnique: jest.fn(),
      },
    };
    const module = await Test.createTestingModule({
      providers: [
        ServantsService,
        { provide: StudentNotificationsService, useValue: { notify: jest.fn(), notifyOrRefresh: jest.fn() } },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: PrismaService, useValue: prismaMock },
        { provide: GamificationService, useValue: { addXp: jest.fn(), awardBadge: jest.fn() } },
      ],
    }).compile();
    service = module.get<ServantsService>(ServantsService);
    prisma = module.get(PrismaService);
    jest.clearAllMocks();
  });

  it('should return profile for same-school viewer', async () => {
    prisma.user.findUnique.mockImplementation(async (args) => {
      if (args.where.id === 'servant-1') return mockUser;
      if (args.where.id === 'viewer-1') return mockViewerSameSchool;
      return null;
    });

    const result = await service.getServantProfile('servant-1', 'viewer-1');
    expect(result).toBeDefined();
    expect(result?.userId).toBe('servant-1');
    expect(result?.name).toBe('John Doe');
    expect(result?.roles).toEqual(['servant']);
    expect(result?.yearsOfService).toBe(5);
    expect(result?.totalStudents).toBe(50);
    expect(result?.assignedLevel).toBe('Level 1');
    expect(result?.assignedGroup).toBe('Group A');
    expect(result?.teachingSubjects).toEqual(['coptic_hymns']);
  });

  it('hides a servant profile from a fellow servant in the same school', async () => {
    prisma.user.findUnique.mockImplementation(async (args) => {
      if (args.where.id === 'servant-1') return mockUser;
      if (args.where.id === 'peer-1') return { id: 'peer-1', schoolId: 'school-1', userRoles: [{ role: { name: 'servant' } }] };
      return null;
    });
    expect(await service.getServantProfile('servant-1', 'peer-1')).toBeNull();
  });

  it('lets a level leader open a servant profile but without pending milestones', async () => {
    prisma.user.findUnique.mockImplementation(async (args) => {
      if (args.where.id === 'servant-1') return mockUser;
      if (args.where.id === 'll-1') return { id: 'll-1', schoolId: 'school-1', userRoles: [{ role: { name: 'level_leader' } }] };
      return null;
    });
    const result = await service.getServantProfile('servant-1', 'll-1');
    expect(result?.userId).toBe('servant-1');
    expect(result?.newMilestones).toBeUndefined();
  });

  it('gives the servant their own profile with unseen milestones and the next milestone', async () => {
    prisma.user.findUnique.mockImplementation(async (args) => (args.where.id === 'servant-1' ? { ...mockUser, userRoles: [{ role: { name: 'servant' } }] } : null));
    prisma.servantMilestone = { findMany: jest.fn().mockResolvedValue([{ type: 'students_taught', threshold: 50, label: '50th student taught', reachedAt: new Date() }]) };
    const result = await service.getServantProfile('servant-1', 'servant-1');
    expect(prisma.servantMilestone.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'servant-1', seenAt: null } }));
    expect(result?.newMilestones?.[0]).toMatchObject({ threshold: 50, labelAr: 'الطالب رقم 50' });
    // 5y/50 students/100 sessions/25 hymns: closest next target is sessions 250? no — hymns 50 (50%), students 100 (50%), sessions 250 (40%), years 10 (50%)
    expect(result?.nextMilestone).toBeTruthy();
    expect(result?.nextMilestone?.remaining).toBe(result!.nextMilestone!.target - result!.nextMilestone!.current);
  });

  it('should return null for different-school viewer', async () => {
    prisma.user.findUnique.mockImplementation(async (args) => {
      if (args.where.id === 'servant-1') return mockUser;
      if (args.where.id === 'viewer-other') return { ...mockViewerDifferentSchool, userRoles: [{ role: { name: 'admin' } }] };
      return null;
    });

    const result = await service.getServantProfile('servant-1', 'viewer-other');
    expect(result).toBeNull();
  });

  it('should return null if user not found', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    const result = await service.getServantProfile('nonexistent', 'viewer-1');
    expect(result).toBeNull();
  });

  it('should return null if user is deleted', async () => {
    const deletedUser = { ...mockUser, deletedAt: new Date() };
    prisma.user.findUnique.mockImplementation(async (args) => {
      if (args.where.id === 'servant-1') return deletedUser;
      if (args.where.id === 'viewer-1') return mockViewerSameSchool;
      return null;
    });
    const result = await service.getServantProfile('servant-1', 'viewer-1');
    expect(result).toBeNull();
  });

  it('returns metadata.dateJoined when set', async () => {
    const userWithDateJoined = {
      ...mockUser,
      metadata: { dateJoined: '2020-01-15', teachingSubjects: [] },
    };
    prisma.user.findUnique.mockImplementation(async (args) => {
      if (args.where.id === 'servant-1') return userWithDateJoined;
      if (args.where.id === 'viewer-1') return mockViewerSameSchool;
      return null;
    });

    const result = await service.getServantProfile('servant-1', 'viewer-1');
    expect(result?.dateJoined).toBe('2020-01-15');
  });

  it('falls back to user.createdAt when metadata.dateJoined is absent', async () => {
    prisma.user.findUnique.mockImplementation(async (args) => {
      if (args.where.id === 'servant-1') return mockUser;
      if (args.where.id === 'viewer-1') return mockViewerSameSchool;
      return null;
    });

    const result = await service.getServantProfile('servant-1', 'viewer-1');
    expect(result?.dateJoined).toBe('2021-06-01T00:00:00.000Z');
  });
});

describe('computeServantStats totalHymns', () => {
  let service: ServantsService;
  let prisma: any;

  beforeEach(async () => {
    const prismaMock = {
      user: { findUnique: jest.fn() },
      attendanceSession: { count: jest.fn(), findMany: jest.fn() },
      attendanceRecord: { groupBy: jest.fn() },
      student: { count: jest.fn() },
      hymnPracticeSession: { count: jest.fn() },
      level: { findUnique: jest.fn() },
      group: { findUnique: jest.fn() },
    };
    const module = await Test.createTestingModule({
      providers: [
        ServantsService,
        { provide: StudentNotificationsService, useValue: { notify: jest.fn(), notifyOrRefresh: jest.fn() } },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: PrismaService, useValue: prismaMock },
        { provide: GamificationService, useValue: { addXp: jest.fn(), awardBadge: jest.fn() } },
      ],
    }).compile();
    service = module.get<ServantsService>(ServantsService);
    prisma = module.get(PrismaService);
    jest.clearAllMocks();
  });

  it('counts distinct curriculum items from the servant sessions, not the catalog', async () => {
    prisma.attendanceSession.count.mockResolvedValue(10);
    prisma.attendanceRecord.groupBy.mockResolvedValue([]);
    prisma.attendanceSession.findMany.mockResolvedValue([
      { subjectItemId: 'h1' },
      { subjectItemId: 'h1' },
      { subjectItemId: 'h2' },
      { subjectItemId: null },
    ]);
    prisma.hymnPracticeSession.count.mockResolvedValue(3);

    const stats = await (service as any).computeServantStats({
      id: 's1', schoolId: 'school-1', createdAt: new Date('2020-01-01T00:00:00.000Z'), metadata: {},
    });

    expect(prisma.attendanceSession.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ servantId: 's1' }) }),
    );
    expect(stats.totalHymns).toBe(2);
  });

  it('uses the passed-in user instead of re-fetching it', async () => {
    prisma.attendanceSession.count.mockResolvedValue(4);
    prisma.student.count.mockResolvedValue(7);
    prisma.attendanceSession.findMany.mockResolvedValue([]);
    prisma.hymnPracticeSession.count.mockResolvedValue(0);
    prisma.level.findUnique.mockResolvedValue({ name: 'Level 2' });
    prisma.group.findUnique.mockResolvedValue({ name: 'Group B' });

    const stats = await (service as any).computeServantStats({
      id: 's1',
      schoolId: 'school-1',
      createdAt: new Date(),
      metadata: { dateJoined: '2000-01-01', groupId: 'g1', levelId: 'l1', teachingGender: 'male' },
    });

    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.student.count).toHaveBeenCalledWith({
      where: { schoolId: 'school-1', deletedAt: null, status: 'active', groupId: 'g1', levelId: 'l1', gender: 'male' },
    });
    expect(prisma.attendanceRecord.groupBy).not.toHaveBeenCalled();
    expect(prisma.level.findUnique).toHaveBeenCalledWith({ where: { id: 'l1' }, select: { name: true } });
    expect(prisma.group.findUnique).toHaveBeenCalledWith({ where: { id: 'g1' }, select: { name: true } });
    expect(stats).toMatchObject({
      totalSessions: 4,
      totalStudents: 7,
      totalHymns: 0,
      totalReviews: 0,
      currentLevelName: 'Level 2',
      currentGroupName: 'Group B',
    });
    expect(stats.yearsOfService).toBeGreaterThanOrEqual(25);
  });

  it('skips the level/group lookups and falls back to attendance records without an assignment', async () => {
    prisma.attendanceSession.count.mockResolvedValue(0);
    prisma.attendanceRecord.groupBy.mockResolvedValue([{ studentId: 'a' }, { studentId: 'b' }]);
    prisma.attendanceSession.findMany.mockResolvedValue([]);
    prisma.hymnPracticeSession.count.mockResolvedValue(0);

    const stats = await (service as any).computeServantStats({
      id: 's1', schoolId: 'school-1', createdAt: new Date(), metadata: null,
    });

    expect(prisma.level.findUnique).not.toHaveBeenCalled();
    expect(prisma.group.findUnique).not.toHaveBeenCalled();
    expect(prisma.student.count).not.toHaveBeenCalled();
    expect(stats).toMatchObject({ totalStudents: 2, currentLevelName: null, currentGroupName: null });
  });
});

describe('updateServantProfiles', () => {
  let service: ServantsService;
  let prisma: any;
  let notifications: { createNotification: jest.Mock };

  const servantRow = (over: Record<string, any> = {}) => ({
    id: 's1',
    schoolId: 'school-1',
    metadata: {},
    createdAt: new Date(),
    userRoles: [{ role: { name: 'servant' } }],
    ...over,
  });

  beforeEach(async () => {
    notifications = { createNotification: jest.fn() };
    const prismaMock = {
      user: { findMany: jest.fn(), findUnique: jest.fn() },
      userRole: { findMany: jest.fn() },
      attendanceSession: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      attendanceRecord: { groupBy: jest.fn().mockResolvedValue([]) },
      student: { count: jest.fn().mockResolvedValue(0) },
      hymnPracticeSession: { count: jest.fn().mockResolvedValue(0) },
      level: { findUnique: jest.fn() },
      group: { findUnique: jest.fn() },
      servantProfile: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        upsert: jest.fn(),
        update: jest.fn(),
      },
      servantMilestone: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        upsert: jest.fn(),
      },
    };
    const module = await Test.createTestingModule({
      providers: [
        ServantsService,
        { provide: StudentNotificationsService, useValue: { notify: jest.fn(), notifyOrRefresh: jest.fn() } },
        { provide: NotificationsService, useValue: notifications },
        { provide: PrismaService, useValue: prismaMock },
        { provide: GamificationService, useValue: { addXp: jest.fn(), awardBadge: jest.fn() } },
      ],
    }).compile();
    service = module.get<ServantsService>(ServantsService);
    prisma = module.get(PrismaService);
  });

  it('loads only the needed user columns plus roles, and preloads existing profiles in one query', async () => {
    prisma.user.findMany.mockResolvedValue([servantRow({ id: 's1' }), servantRow({ id: 's2' })]);
    prisma.servantProfile.findMany.mockResolvedValue([{ userId: 's1' }]);
    prisma.servantProfile.upsert.mockImplementation(async ({ where }: any) => ({
      id: `p-${where.userId}`,
      previousRoles: ['servant'],
    }));

    const res = await service.updateServantProfiles();

    expect(res).toEqual({ updated: 2 });
    const args = prisma.user.findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      deletedAt: null,
      userRoles: { some: { role: { name: { in: ['servant', 'group_leader', 'level_leader'] } } } },
    });
    expect(args.select).toEqual({
      id: true,
      schoolId: true,
      metadata: true,
      createdAt: true,
      userRoles: { select: { role: { select: { name: true } } } },
    });
    expect(prisma.servantProfile.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.servantProfile.findMany).toHaveBeenCalledWith({
      where: { userId: { in: ['s1', 's2'] } },
      select: { userId: true },
    });
    // No per-servant re-fetches.
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.servantProfile.findUnique).not.toHaveBeenCalled();
    expect(prisma.userRole.findMany).not.toHaveBeenCalled();
    expect(prisma.servantProfile.upsert).toHaveBeenCalledTimes(2);
  });

  it('treats servants without a preloaded profile as a silent first run', async () => {
    // 10 students crosses the first students_taught threshold: verify silent vs. notified.
    prisma.student.count.mockResolvedValue(10);
    prisma.user.findMany.mockResolvedValue([
      servantRow({ id: 'old', metadata: { groupId: 'g1' } }),
      servantRow({ id: 'new', metadata: { groupId: 'g1' } }),
    ]);
    prisma.servantProfile.findMany.mockResolvedValue([{ userId: 'old' }]);
    prisma.servantProfile.upsert.mockImplementation(async ({ where }: any) => ({
      id: `p-${where.userId}`,
      previousRoles: ['servant'],
    }));

    await service.updateServantProfiles();

    const upserts = prisma.servantMilestone.upsert.mock.calls.map((c: any) => c[0]);
    const newUserUpserts = upserts.filter((u: any) => u.create.userId === 'new');
    const oldUserUpserts = upserts.filter((u: any) => u.create.userId === 'old');
    expect(newUserUpserts.length).toBeGreaterThan(0);
    expect(newUserUpserts.every((u: any) => u.create.seenAt instanceof Date)).toBe(true);
    expect(oldUserUpserts.length).toBeGreaterThan(0);
    expect(oldUserUpserts.every((u: any) => u.create.seenAt === null)).toBe(true);
    const notifiedUsers = notifications.createNotification.mock.calls.map((c: any) => c[0].userId);
    expect(notifiedUsers).toContain('old');
    expect(notifiedUsers).not.toContain('new');
  });

  it('detects new roles from the roles loaded with the servant list', async () => {
    prisma.user.findMany.mockResolvedValue([
      servantRow({ id: 's1', userRoles: [{ role: { name: 'servant' } }, { role: { name: 'group_leader' } }] }),
    ]);
    prisma.servantProfile.findMany.mockResolvedValue([{ userId: 's1' }]);
    prisma.servantProfile.upsert.mockResolvedValue({ id: 'p-s1', previousRoles: ['servant'] });

    await service.updateServantProfiles();

    expect(prisma.userRole.findMany).not.toHaveBeenCalled();
    expect(prisma.servantMilestone.create).toHaveBeenCalledTimes(1);
    expect(prisma.servantMilestone.create.mock.calls[0][0].data).toMatchObject({
      userId: 's1',
      type: 'role_change',
      label: 'Promoted to Group Leader',
      seenAt: null,
    });
    expect(prisma.servantProfile.update).toHaveBeenCalledWith({
      where: { userId: 's1' },
      data: { previousRoles: ['servant', 'group_leader'] },
    });
  });

  it('skips the profile preload when there are no servants', async () => {
    prisma.user.findMany.mockResolvedValue([]);

    const res = await service.updateServantProfiles();

    expect(res).toEqual({ updated: 0 });
    expect(prisma.servantProfile.findMany).not.toHaveBeenCalled();
  });
});

describe('getServantTimeline', () => {
  let service: ServantsService;
  let prisma: any;

  const mockMilestones = [
    { type: 'years_of_service', threshold: 1, label: '1 year of service', reachedAt: new Date('2022-01-01') },
    { type: 'students_taught', threshold: 10, label: '10th student taught', reachedAt: new Date('2023-06-15') },
  ];

  beforeEach(async () => {
    const prismaMock = {
      servantMilestone: {
        findMany: jest.fn(),
      },
    };
    const module = await Test.createTestingModule({
      providers: [
        ServantsService,
        { provide: StudentNotificationsService, useValue: { notify: jest.fn(), notifyOrRefresh: jest.fn() } },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: PrismaService, useValue: prismaMock },
        { provide: GamificationService, useValue: { addXp: jest.fn(), awardBadge: jest.fn() } },
      ],
    }).compile();
    service = module.get<ServantsService>(ServantsService);
    prisma = module.get(PrismaService);
    jest.clearAllMocks();
  });

  it('should return timeline for owner', async () => {
    prisma.servantMilestone.findMany.mockResolvedValue(mockMilestones);
    const result = await service.getServantTimeline('servant-1', 'servant-1');
    expect(Array.isArray(result)).toBe(true);
    expect(result).toHaveLength(2);
    expect(result[0].type).toBe('years_of_service');
    expect(result[1].type).toBe('students_taught');
    expect(prisma.servantMilestone.findMany).toHaveBeenCalledWith({
      where: { userId: 'servant-1' },
      orderBy: { reachedAt: 'asc' },
      select: { type: true, threshold: true, label: true, reachedAt: true },
    });
  });

  it('should return empty array for non-owner', async () => {
    const result = await service.getServantTimeline('servant-1', 'other-user');
    expect(result).toEqual([]);
    expect(prisma.servantMilestone.findMany).not.toHaveBeenCalled();
  });

  it('should return empty array if no milestones', async () => {
    prisma.servantMilestone.findMany.mockResolvedValue([]);
    const result = await service.getServantTimeline('servant-1', 'servant-1');
    expect(result).toEqual([]);
  });
});

describe('checkAndLogMilestones', () => {
  let service: ServantsService;
  let prisma: any;
  let notifications: any;

  beforeEach(async () => {
    const prismaMock = {
      servantMilestone: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn(),
        updateMany: jest.fn(),
      },
    };
    const module = await Test.createTestingModule({
      providers: [
        ServantsService,
        { provide: StudentNotificationsService, useValue: { notify: jest.fn(), notifyOrRefresh: jest.fn() } },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: PrismaService, useValue: prismaMock },
        { provide: GamificationService, useValue: { addXp: jest.fn(), awardBadge: jest.fn() } },
      ],
    }).compile();
    service = module.get<ServantsService>(ServantsService);
    prisma = module.get(PrismaService);
    notifications = module.get(NotificationsService);
    jest.clearAllMocks();
    prisma.servantMilestone.findMany.mockResolvedValue([]);
  });

  it('should create milestones when thresholds are crossed', async () => {
    const stats = {
      yearsOfService: 5,
      totalStudents: 50,
      totalSessions: 100,
      totalHymns: 25,
    };
    // We need to call the private method via any
    await (service as any).checkAndLogMilestones('profile-1', 'servant-1', stats);
    // Expect upsert to be called for each threshold that is <= stats value
    // years_of_service thresholds: [1,3,5,10,15,20] -> 1,3,5
    // students_taught: [10,50,100,500] -> 10,50
    // sessions_taught: [25,50,100,250,500] -> 25,50,100
    // hymns_covered: [10,25,50,100] -> 10,25
    const expectedCalls = 10;
    expect(prisma.servantMilestone.upsert).toHaveBeenCalledTimes(expectedCalls);
    // Verify first few calls
    expect(prisma.servantMilestone.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId_type_threshold: { userId: 'servant-1', type: 'years_of_service', threshold: 1 } },
        create: expect.objectContaining({ label: '1 year of service' }),
      }),
    );
  });

  it('should not create milestones when thresholds not crossed', async () => {
    const stats = {
      yearsOfService: 0,
      totalStudents: 5,
      totalSessions: 10,
      totalHymns: 5,
    };
    await (service as any).checkAndLogMilestones('profile-1', 'servant-1', stats);
    expect(prisma.servantMilestone.upsert).not.toHaveBeenCalled();
  });

  it('should create milestones at exact thresholds', async () => {
    const stats = {
      yearsOfService: 1,
      totalStudents: 10,
      totalSessions: 25,
      totalHymns: 10,
    };
    await (service as any).checkAndLogMilestones('profile-1', 'servant-1', stats);
    // Each type has exactly one threshold met
    expect(prisma.servantMilestone.upsert).toHaveBeenCalledTimes(4);
    // Verify each type
    const calls = prisma.servantMilestone.upsert.mock.calls;
    const types = calls.map(call => call[0].where.userId_type_threshold.type);
    expect(types).toEqual(
      expect.arrayContaining(['years_of_service', 'students_taught', 'sessions_taught', 'hymns_covered']),
    );
  });

  const stats = { yearsOfService: 1, totalStudents: 10, totalSessions: 25, totalHymns: 10 };

  it('notifies the servant about each newly reached milestone, with a link to the profile', async () => {
    await (service as any).checkAndLogMilestones('profile-1', 'servant-1', stats, { schoolId: 'school-1' });
    expect(notifications.createNotification).toHaveBeenCalledTimes(4);
    expect(notifications.createNotification).toHaveBeenCalledWith(expect.objectContaining({
      schoolId: 'school-1', userId: 'servant-1', type: 'servant_milestone',
      linkPath: '/dashboard/servants/servant-1/profile', bodyAr: expect.stringContaining('سنة'),
    }));
    expect(prisma.servantMilestone.upsert.mock.calls[0][0].create.seenAt).toBeNull();
  });

  it('does not re-create or re-notify milestones that already exist', async () => {
    prisma.servantMilestone.findMany.mockResolvedValue([
      { type: 'years_of_service', threshold: 1 }, { type: 'students_taught', threshold: 10 },
    ]);
    await (service as any).checkAndLogMilestones('profile-1', 'servant-1', stats, { schoolId: 'school-1' });
    expect(prisma.servantMilestone.upsert).toHaveBeenCalledTimes(2);
    expect(notifications.createNotification).toHaveBeenCalledTimes(2);
  });

  it('backfills silently on a first run: already seen, no notifications', async () => {
    await (service as any).checkAndLogMilestones('profile-1', 'servant-1', stats, { schoolId: 'school-1', silent: true });
    expect(prisma.servantMilestone.upsert).toHaveBeenCalledTimes(4);
    expect(prisma.servantMilestone.upsert.mock.calls[0][0].create.seenAt).toBeInstanceOf(Date);
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });

  it('uses correct English ordinals', async () => {
    await (service as any).checkAndLogMilestones('profile-1', 'servant-1', { ...stats, totalStudents: 250 }, { silent: true });
    const labels = prisma.servantMilestone.upsert.mock.calls.map((c: any) => c[0].create.label);
    expect(labels).toEqual(expect.arrayContaining(['10th student taught', '50th student taught', '100th student taught', '250th student taught']));
  });

  it('markMilestonesSeen only touches unseen rows of that servant', async () => {
    prisma.servantMilestone.updateMany.mockResolvedValue({ count: 2 });
    expect(await service.markMilestonesSeen('servant-1')).toEqual({ marked: 2 });
    expect(prisma.servantMilestone.updateMany).toHaveBeenCalledWith({
      where: { userId: 'servant-1', seenAt: null }, data: { seenAt: expect.any(Date) },
    });
  });
});

describe('getSchoolServantSummary', () => {
  let service: ServantsService;
  let prisma: any;

  const prismaMock = { user: { findMany: jest.fn() } };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ServantsService,
        { provide: StudentNotificationsService, useValue: { notify: jest.fn(), notifyOrRefresh: jest.fn() } },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: PrismaService, useValue: prismaMock },
        { provide: GamificationService, useValue: { addXp: jest.fn(), awardBadge: jest.fn() } },
      ],
    }).compile();
    service = module.get<ServantsService>(ServantsService);
    prisma = module.get(PrismaService);
    jest.clearAllMocks();
  });

  it('returns metadata.dateJoined when set', async () => {
    prisma.user.findMany.mockResolvedValue([
      {
        id: 'u2',
        firstName: 'A',
        lastName: 'B',
        avatarUrl: null,
        createdAt: new Date('2021-06-01T00:00:00.000Z'),
        metadata: { dateJoined: '2020-01-15' },
        servantProfile: null,
        userRoles: [{ role: { name: 'servant' } }],
      },
    ] as any);

    const result = await service.getSchoolServantSummary('school-1');
    expect(result[0].dateJoined).toBe('2020-01-15');
  });

  it('falls back to user.createdAt when metadata.dateJoined is absent', async () => {
    prisma.user.findMany.mockResolvedValue([
      {
        id: 'u2',
        firstName: 'A',
        lastName: 'B',
        avatarUrl: null,
        createdAt: new Date('2021-06-01T00:00:00.000Z'),
        metadata: {},
        servantProfile: null,
        userRoles: [{ role: { name: 'servant' } }],
      },
    ] as any);

    const result = await service.getSchoolServantSummary('school-1');
    expect(result[0].dateJoined).toBe(new Date('2021-06-01T00:00:00.000Z').toISOString());
  });
});

describe('ServantsService.rejectLiturgy', () => {
  let service: ServantsService;
  let prisma: any;

  const prismaMock = {
    familyLiturgy: { findUnique: jest.fn(), update: jest.fn(), delete: jest.fn() },
    user: { findUnique: jest.fn() },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ServantsService,
        { provide: StudentNotificationsService, useValue: { notify: jest.fn(), notifyOrRefresh: jest.fn() } },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: PrismaService, useValue: prismaMock },
        { provide: GamificationService, useValue: { addXp: jest.fn(), awardBadge: jest.fn() } },
      ],
    }).compile();
    service = module.get<ServantsService>(ServantsService);
    prisma = module.get(PrismaService);
    jest.clearAllMocks();
    prisma.familyLiturgy.findUnique.mockResolvedValue({
      id: 'fl1', studentId: 'stu-1', status: 'pending', student: { schoolId: 'school-1' },
    });
    prisma.user.findUnique.mockResolvedValue({ schoolId: 'school-1' });
    prisma.familyLiturgy.update.mockImplementation(({ data }: any) =>
      Promise.resolve({ id: 'fl1', ...data }),
    );
  });

  // The whole point of this change: the claim must survive a rejection.
  it('never deletes the claim', async () => {
    await service.rejectLiturgy('fl1', 'staff-1', 'Wrong date');
    expect(prisma.familyLiturgy.delete).not.toHaveBeenCalled();
  });

  it('marks the claim rejected and records who, when and why', async () => {
    const res: any = await service.rejectLiturgy('fl1', 'staff-1', 'Not at this liturgy');

    const data = prisma.familyLiturgy.update.mock.calls[0][0].data;
    expect(data.status).toBe('rejected');
    expect(data.rejectedBy).toBe('staff-1');
    expect(data.rejectedAt).toBeInstanceOf(Date);
    expect(data.rejectionReason).toBe('Not at this liturgy');
    expect(res.status).toBe('rejected');
  });

  it('clears any earlier verification so the two cannot both stand', async () => {
    await service.rejectLiturgy('fl1', 'staff-1', 'Filed twice');
    const data = prisma.familyLiturgy.update.mock.calls[0][0].data;
    expect(data.verifiedBy).toBeNull();
    expect(data.verifiedAt).toBeNull();
  });

  it('stores a whitespace-only reason as null rather than as blank text', async () => {
    await service.rejectLiturgy('fl1', 'staff-1', '   ');
    expect(prisma.familyLiturgy.update.mock.calls[0][0].data.rejectionReason).toBeNull();
  });

  it('refuses a claim from another school and changes nothing', async () => {
    prisma.user.findUnique.mockResolvedValue({ schoolId: 'other-school' });
    await expect(service.rejectLiturgy('fl1', 'staff-1', 'nope')).rejects.toMatchObject({ status: 403 });
    expect(prisma.familyLiturgy.update).not.toHaveBeenCalled();
    expect(prisma.familyLiturgy.delete).not.toHaveBeenCalled();
  });

  it('404s on an unknown claim', async () => {
    prisma.familyLiturgy.findUnique.mockResolvedValue(null);
    await expect(service.rejectLiturgy('nope', 'staff-1', 'x')).rejects.toMatchObject({ status: 404 });
  });
});

describe('toggleActive', () => {
  let service: ServantsService;
  let prisma: any;

  beforeEach(async () => {
    const prismaMock = {
      user: { findUnique: jest.fn(), update: jest.fn() },
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ServantsService,
        { provide: StudentNotificationsService, useValue: { notify: jest.fn() } },
        { provide: NotificationsService, useValue: { createNotification: jest.fn() } },
        { provide: PrismaService, useValue: prismaMock },
        { provide: GamificationService, useValue: { addXp: jest.fn(), awardBadge: jest.fn() } },
      ],
    }).compile();
    service = module.get<ServantsService>(ServantsService);
    prisma = module.get(PrismaService);
    jest.clearAllMocks();
  });

  it('toggles active to inactive', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', isActive: true, deletedAt: null });
    prisma.user.update.mockResolvedValue({ id: 'u1', isActive: false });
    const res: any = await service.toggleActive('u1');
    expect(res.isActive).toBe(false);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'u1' }, data: { isActive: false } }),
    );
  });

  it('toggles inactive to active', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', isActive: false, deletedAt: null });
    prisma.user.update.mockResolvedValue({ id: 'u1', isActive: true });
    const res: any = await service.toggleActive('u1');
    expect(res.isActive).toBe(true);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'u1' }, data: { isActive: true } }),
    );
  });

  it('404s on deleted or unknown servant', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.toggleActive('nope')).rejects.toMatchObject({ status: 404 });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});
