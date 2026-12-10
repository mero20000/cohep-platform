import { Test, TestingModule } from '@nestjs/testing';
import { ReportsService } from './reports.service';
import { PrismaService } from '../../database/prisma.service';
import { SchoolResolver } from '../../common/utils/school-resolver';

describe('ReportsService', () => {
  let service: ReportsService;
  let prisma: any;

  const schoolId = 'school-1';
  const churchId = 'church-1';

  const prismaMock = {
    attendanceSession: { findMany: jest.fn(), count: jest.fn() },
    attendanceRecord: { findMany: jest.fn(), groupBy: jest.fn(), count: jest.fn() },
    $queryRaw: jest.fn(),
    student: { findMany: jest.fn(), count: jest.fn() },
    assessmentSubmission: { count: jest.fn() },
    xPTransaction: { aggregate: jest.fn(), count: jest.fn() },
    userRole: { findMany: jest.fn(), count: jest.fn() },
    church: { findMany: jest.fn(), findUnique: jest.fn() },
    school: { findMany: jest.fn(), findUnique: jest.fn() },
    studentBadge: { count: jest.fn() },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReportsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: SchoolResolver, useValue: { resolve: jest.fn().mockResolvedValue(schoolId) } },
      ],
    }).compile();

    service = module.get<ReportsService>(ReportsService);
    prisma = module.get(PrismaService);
    jest.clearAllMocks();
  });

  // ── helpers ──────────────────────────────────────────────────────────────

  /** Set every mock to a safe default so tests only override what they need. */
  function setDefaults() {
    prismaMock.attendanceSession.findMany.mockResolvedValue([]);
    prismaMock.attendanceSession.count.mockResolvedValue(0);
    prismaMock.attendanceRecord.findMany.mockResolvedValue([]);
    prismaMock.attendanceRecord.groupBy.mockResolvedValue([]);
    prismaMock.attendanceRecord.count.mockResolvedValue(0);
    prismaMock.$queryRaw.mockResolvedValue([]);
    prismaMock.student.findMany.mockResolvedValue([]);
    prismaMock.student.count.mockResolvedValue(0);
    prismaMock.assessmentSubmission.count.mockResolvedValue(0);
    prismaMock.xPTransaction.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
    prismaMock.xPTransaction.count.mockResolvedValue(0);
    prismaMock.userRole.findMany.mockResolvedValue([]);
    prismaMock.userRole.count.mockResolvedValue(0);
    prismaMock.church.findMany.mockResolvedValue([]);
    prismaMock.church.findUnique.mockResolvedValue(null);
    prismaMock.school.findMany.mockResolvedValue([]);
    prismaMock.school.findUnique.mockResolvedValue(null);
    prismaMock.studentBadge.count.mockResolvedValue(0);
  }

  // ── getPriestPulse ──────────────────────────────────────────────────────

  describe('getPriestPulse', () => {
    /**
     * attendanceRecord.findMany serves two queries: the 8-week attendance trend and the at-risk lookup.
     * Tell them apart by the date window: only the at-risk query has an upper bound.
     */
    function mockAttendanceRecords({ trend = [] as any[], risk = [] as any[] } = {}) {
      prismaMock.attendanceRecord.findMany.mockImplementation((args: any) =>
        Promise.resolve('lte' in args.where.attendanceSession.scheduledDate ? risk : trend),
      );
    }
    const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
    const trendRow = (status: string, n: number) => ({ status, attendanceSession: { scheduledDate: daysAgo(n) } });
    const riskRow = (studentId: string, status: string, n: number) => ({ studentId, status, attendanceSession: { scheduledDate: daysAgo(n) } });

    it('returns health score, attendance rates, and signals', async () => {
      setDefaults();
      // Last 7 days: 1 present + 1 absent => 50%. The 7 days before: no class at all.
      mockAttendanceRecords({ trend: [trendRow('present', 1), trendRow('absent', 1)] });
      prismaMock.student.count.mockResolvedValue(10);
      prismaMock.xPTransaction.aggregate.mockResolvedValue({ _sum: { amount: 100 } });
      prismaMock.xPTransaction.count.mockResolvedValue(5);
      prismaMock.attendanceRecord.groupBy.mockResolvedValue([{ studentId: 's1' }]);

      const result = await service.getPriestPulse('school-slug');

      expect(result.schoolId).toBe(schoolId);
      expect(result.pulse.attendanceThisWeek).toBe(50);
      // No class the week before: there is nothing to compare with, so no change is claimed (not "+50").
      expect(result.pulse.attendanceLastWeek).toBeNull();
      expect(result.pulse.attendanceTrend).toBeNull();
      expect(result.pulse.studentsAtRisk).toBe(0);
      expect(result.pulse.pendingGrading).toBe(0);
      expect(result.pulse.xpEarnedThisWeek).toBe(100);
      expect(result.pulse.familyPracticeThisWeek).toBe(5);
      expect(result.pulse.activeStudentsThisWeek).toBe(1);
      expect(result.pulse.totalStudents).toBe(10);
      expect(result.pulse.healthScore).toBeGreaterThan(0);
      expect(result.pulse.healthScore).toBeLessThanOrEqual(100);
      // The score shows its working, and the working adds up to the score.
      expect(result.pulse.healthBreakdown).toHaveLength(4);
      expect(result.pulse.healthBreakdown.reduce((a: number, c: any) => a + c.points, 0)).toBe(result.pulse.healthScore);
      expect(result.signals).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'success' })]));
      expect(result.generatedAt).toBeInstanceOf(Date);
    });

    it('counts at-risk students with 3 consecutive absences and emits warning signal', async () => {
      setDefaults();
      mockAttendanceRecords({
        risk: [
          // s1: three absences in a row => at risk
          riskRow('s1', 'absent', 5), riskRow('s1', 'absent', 12), riskRow('s1', 'absent', 19),
          // s2: absent, absent, then present (older) => the newest run is only 2
          riskRow('s2', 'absent', 5), riskRow('s2', 'absent', 12), riskRow('s2', 'present', 19),
        ],
      });

      const result = await service.getPriestPulse(schoolId);

      expect(result.pulse.studentsAtRisk).toBe(1);
      const warningSignal = result.signals.find((s: any) => s.type === 'warning');
      expect(warningSignal).toBeDefined();
      expect(warningSignal.messageEn).toContain('1 student has missed 3+ sessions');
    });

    it('does not query once per student: the at-risk lookup is the same size for 3 or 3,000 students', async () => {
      setDefaults();
      mockAttendanceRecords({});
      prismaMock.student.count.mockResolvedValue(3000);

      await service.getPriestPulse(schoolId);

      // trend + at-risk, nothing per student
      expect(prismaMock.attendanceRecord.findMany).toHaveBeenCalledTimes(2);
      expect(prismaMock.student.findMany).not.toHaveBeenCalled();
    });

    it('counts only ACTIVE students, and only class sessions, as at risk', async () => {
      setDefaults();
      mockAttendanceRecords({});

      await service.getPriestPulse(schoolId);

      const riskCall = prismaMock.attendanceRecord.findMany.mock.calls
        .map((c: any[]) => c[0])
        .find((a: any) => 'lte' in a.where.attendanceSession.scheduledDate);
      expect(riskCall.where.student).toMatchObject({ status: 'active', deletedAt: null });
      expect(riskCall.where.attendanceSession.AND[0]).toMatchObject({ type: 'class' });
    });

    it('a week with no class is "no data", not 0%, and does not lower the health score', async () => {
      setDefaults();
      mockAttendanceRecords({});
      prismaMock.xPTransaction.count.mockResolvedValue(1);

      const result = await service.getPriestPulse(schoolId);

      expect(result.pulse.attendanceThisWeek).toBeNull();
      expect(result.pulse.healthScore).toBe(100);
      expect(result.pulse.healthBreakdown.find((c: any) => c.key === 'attendance')!.counted).toBe(false);
    });

    it('emits info signal when there are pending gradings', async () => {
      setDefaults();

      prismaMock.attendanceSession.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      prismaMock.student.findMany.mockResolvedValue([]);
      prismaMock.assessmentSubmission.count.mockResolvedValue(3);
      prismaMock.xPTransaction.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
      prismaMock.xPTransaction.count.mockResolvedValue(0);
      prismaMock.attendanceRecord.groupBy.mockResolvedValue([]);

      const result = await service.getPriestPulse(schoolId);

      expect(result.pulse.pendingGrading).toBe(3);
      const infoSignal = result.signals.find((s: any) => s.type === 'info');
      expect(infoSignal).toBeDefined();
      expect(infoSignal.messageEn).toContain('3 assessments are waiting to be graded');
    });

    it('emits attendance-improved signal when this week is 5%+ above last week', async () => {
      setDefaults();
      // Last 7 days: 100%. The 7 days before: 50%.
      mockAttendanceRecords({
        trend: [trendRow('present', 1), trendRow('present', 2), trendRow('present', 9), trendRow('absent', 9)],
      });

      const result = await service.getPriestPulse(schoolId);

      expect(result.pulse.attendanceThisWeek).toBe(100);
      expect(result.pulse.attendanceLastWeek).toBe(50);
      expect(result.pulse.attendanceTrend).toBe(50);
      const successSignal = result.signals.find(
        (s: any) => s.type === 'success' && s.messageEn.includes('Attendance improved'),
      );
      expect(successSignal).toBeDefined();
    });

    it('includes family practice signal when families practiced this week', async () => {
      setDefaults();

      prismaMock.attendanceSession.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      prismaMock.student.findMany.mockResolvedValue([]);
      prismaMock.assessmentSubmission.count.mockResolvedValue(0);
      prismaMock.xPTransaction.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
      prismaMock.xPTransaction.count.mockResolvedValue(2);
      prismaMock.attendanceRecord.groupBy.mockResolvedValue([]);

      const result = await service.getPriestPulse(schoolId);

      expect(result.pulse.familyPracticeThisWeek).toBe(2);
      const familySignal = result.signals.find(
        (s: any) => s.type === 'success' && s.messageEn.includes('famil'),
      );
      expect(familySignal).toBeDefined();
      expect(familySignal.messageEn).toContain('2 families practiced hymns at home');
    });

    it('caps health score at 100', async () => {
      setDefaults();

      // 100% attendance this week => 50 pts
      prismaMock.attendanceSession.findMany
        .mockResolvedValueOnce([
          { id: 'sess-1', attendanceRecords: [{ status: 'present' }] },
        ])
        .mockResolvedValueOnce([]);

      prismaMock.student.findMany.mockResolvedValue([]);
      prismaMock.assessmentSubmission.count.mockResolvedValue(0); // +20 pts
      prismaMock.xPTransaction.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
      prismaMock.xPTransaction.count.mockResolvedValue(1); // family practice > 0 => +10 pts
      prismaMock.attendanceRecord.groupBy.mockResolvedValue([]);
      // 0 at-risk => +20 pts; total = 100 exactly

      const result = await service.getPriestPulse(schoolId);

      expect(result.pulse.healthScore).toBeLessThanOrEqual(100);
    });
  });

  // ── getServantContributions ─────────────────────────────────────────────

  describe('getServantContributions', () => {
    const servantRoles = [
      {
        userId: 'u1',
        user: { id: 'u1', firstName: 'John', lastName: 'Doe', firstNameAr: null, lastNameAr: null, createdAt: new Date('2020-01-01') },
        role: { name: 'servant', displayName: 'Servant' },
      },
      {
        userId: 'u2',
        user: { id: 'u2', firstName: 'Mary', lastName: 'Smith', firstNameAr: 'مريم', lastNameAr: 'سميث', createdAt: new Date('2022-06-01') },
        role: { name: 'group_leader', displayName: 'Group Leader' },
      },
    ];

    it('returns servant list sorted by total sessions', async () => {
      setDefaults();

      prismaMock.userRole.findMany.mockResolvedValue(servantRoles);

      // u1: 10 total, 3 this month, 2 last month, 5 students reached
      // u2: 20 total, 5 this month, 4 last month, 8 students reached
      prismaMock.attendanceSession.count
        // u1
        .mockResolvedValueOnce(10)  // totalSessions
        .mockResolvedValueOnce(3)   // sessionsThisMonth
        .mockResolvedValueOnce(2)   // sessionsLastMonth
        // u2
        .mockResolvedValueOnce(20)  // totalSessions
        .mockResolvedValueOnce(5)   // sessionsThisMonth
        .mockResolvedValueOnce(4);  // sessionsLastMonth

      prismaMock.attendanceRecord.groupBy
        .mockResolvedValueOnce([{ studentId: 's1' }, { studentId: 's2' }, { studentId: 's3' }, { studentId: 's4' }, { studentId: 's5' }])  // u1
        .mockResolvedValueOnce([{ studentId: 's1' }, { studentId: 's2' }, { studentId: 's3' }, { studentId: 's4' }, { studentId: 's5' }, { studentId: 's6' }, { studentId: 's7' }, { studentId: 's8' }]);  // u2

      const result = await service.getServantContributions(schoolId);

      expect(result.servants).toHaveLength(2);
      // Sorted desc by totalSessions: u2 (20) first, u1 (10) second
      expect(result.servants[0].id).toBe('u2');
      expect(result.servants[0].totalSessions).toBe(20);
      expect(result.servants[0].studentsReached).toBe(8);
      expect(result.servants[1].id).toBe('u1');
      expect(result.servants[1].totalSessions).toBe(10);
      expect(result.servants[1].studentsReached).toBe(5);

      expect(result.summary.totalServants).toBe(2);
      expect(result.summary.totalSessionsAllTime).toBe(30);
      expect(result.summary.mostActiveThisMonth).toBeDefined();
      expect(result.summary.mostActiveThisMonth!.sessions).toBe(5);
    });

    it('generates appreciation messages based on session thresholds', async () => {
      setDefaults();

      prismaMock.userRole.findMany.mockResolvedValue([servantRoles[0]]);

      // u1: 120 total sessions => "over 100" appreciation
      prismaMock.attendanceSession.count
        .mockResolvedValueOnce(120)
        .mockResolvedValueOnce(5)
        .mockResolvedValueOnce(3);
      prismaMock.attendanceRecord.groupBy
        .mockResolvedValueOnce([{ studentId: 's1' }, { studentId: 's2' }]);

      const result = await service.getServantContributions(schoolId, true);

      expect(result.servants[0].appreciationEn).toContain('over 100 sessions');
      expect(result.servants[0].appreciationEn).toContain('reached 2 students');
    });

    it('excludes servants with zero sessions when includeAll is false (default)', async () => {
      setDefaults();

      prismaMock.userRole.findMany.mockResolvedValue(servantRoles);

      // u1: 5 total sessions
      // u2: 0 total sessions
      prismaMock.attendanceSession.count
        .mockResolvedValueOnce(5)   // u1 total
        .mockResolvedValueOnce(2)   // u1 this month
        .mockResolvedValueOnce(1)   // u1 last month
        .mockResolvedValueOnce(0)   // u2 total
        .mockResolvedValueOnce(0)   // u2 this month
        .mockResolvedValueOnce(0);  // u2 last month

      prismaMock.attendanceRecord.groupBy
        .mockResolvedValueOnce([{ studentId: 's1' }])  // u1
        .mockResolvedValueOnce([]);                     // u2

      const result = await service.getServantContributions(schoolId);

      // u2 excluded because totalSessions === 0
      expect(result.servants).toHaveLength(1);
      expect(result.servants[0].id).toBe('u1');
      expect(result.excludedZeroActivity).toBe(1);
    });

    it('includes zero-session servants when includeAll is true', async () => {
      setDefaults();

      prismaMock.userRole.findMany.mockResolvedValue(servantRoles);

      prismaMock.attendanceSession.count
        .mockResolvedValueOnce(5)
        .mockResolvedValueOnce(2)
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0);

      prismaMock.attendanceRecord.groupBy
        .mockResolvedValueOnce([{ studentId: 's1' }])
        .mockResolvedValueOnce([]);

      const result = await service.getServantContributions(schoolId, true);

      expect(result.servants).toHaveLength(2);
      expect(result.excludedZeroActivity).toBe(0);
    });

    it('calculates trend as sessionsThisMonth minus sessionsLastMonth', async () => {
      setDefaults();

      prismaMock.userRole.findMany.mockResolvedValue([servantRoles[0]]);

      prismaMock.attendanceSession.count
        .mockResolvedValueOnce(10)  // total
        .mockResolvedValueOnce(7)   // this month
        .mockResolvedValueOnce(3);  // last month

      prismaMock.attendanceRecord.groupBy.mockResolvedValueOnce([]);

      const result = await service.getServantContributions(schoolId, true);

      expect(result.servants[0].trend).toBe(4); // 7 - 3
    });
  });

  // ── getDioceseDashboard ─────────────────────────────────────────────────

  describe('getDioceseDashboard', () => {
    it('returns church data with per-school stats', async () => {
      setDefaults();

      prismaMock.school.findMany.mockResolvedValue([
        { id: 'sch-1', name: 'St. Mark', nameAr: 'مارمرقس', slug: 'st-mark', isActive: true, createdAt: new Date() },
      ]);

      // For the single school sch-1:
      prismaMock.student.count.mockResolvedValue(25);

      // Active students groupBy
      prismaMock.attendanceRecord.groupBy.mockResolvedValue(
        [{ studentId: 's1' }, { studentId: 's2' }],
      );

      // At-risk: the batched query finds nobody at risk
      prismaMock.$queryRaw.mockResolvedValue([]);

      // Servant count
      prismaMock.userRole.count.mockResolvedValue(3);

      // Sessions this week
      prismaMock.attendanceSession.findMany.mockResolvedValue([
        { id: 'sess-1', attendanceRecords: [{ status: 'present' }, { status: 'present' }, { status: 'late' }, { status: 'absent' }] },
      ]);

      // XP this week
      prismaMock.xPTransaction.aggregate.mockResolvedValue({ _sum: { amount: 50 } });

      // Church info
      prismaMock.church.findUnique.mockResolvedValue({ name: 'St. Mark Church', nameAr: 'كنيسة مارمرقس' });

      const result = await service.getDioceseDashboard(churchId);

      expect(result.churchId).toBe(churchId);
      expect(result.churchName).toBe('St. Mark Church');
      expect(result.churchNameAr).toBe('كنيسة مارمرقس');
      expect(result.totalSchools).toBe(1);
      expect(result.totalStudents).toBe(25);
      expect(typeof result.avgHealthScore).toBe('number');
      expect(result.totalAtRisk).toBe(0);
      expect(result.schools).toHaveLength(1);

      const sch = result.schools[0];
      expect(sch.schoolId).toBe('sch-1');
      expect(sch.schoolName).toBe('St. Mark');
      expect(sch.totalStudents).toBe(25);
      expect(sch.servantCount).toBe(3);
      expect(sch.xpThisWeek).toBe(50);
      expect(typeof sch.healthScore).toBe('number');
    });

    it('identifies best-performing school by health score', async () => {
      setDefaults();

      prismaMock.school.findMany.mockResolvedValue([
        { id: 'sch-1', name: 'School A', nameAr: 'أ', slug: 'a', isActive: true, createdAt: new Date() },
        { id: 'sch-2', name: 'School B', nameAr: 'ب', slug: 'b', isActive: true, createdAt: new Date() },
      ]);

      // For sch-1 then sch-2: student counts
      prismaMock.student.count
        .mockResolvedValueOnce(10)
        .mockResolvedValueOnce(5);

      // Active students groupBy: both have some active
      prismaMock.attendanceRecord.groupBy
        .mockResolvedValueOnce([{ studentId: 's1' }])
        .mockResolvedValueOnce([]);

      // At-risk: nobody at risk in either school
      prismaMock.$queryRaw.mockResolvedValue([]);

      // Servant counts
      prismaMock.userRole.count
        .mockResolvedValueOnce(5)   // sch-1
        .mockResolvedValueOnce(0);  // sch-2

      // Sessions this week: sch-1 has 100% attendance, sch-2 has none
      prismaMock.attendanceSession.findMany
        .mockResolvedValueOnce([
          { id: 's1', attendanceRecords: [{ status: 'present' }, { status: 'present' }] },
        ])
        .mockResolvedValueOnce([]);

      // XP
      prismaMock.xPTransaction.aggregate
        .mockResolvedValueOnce({ _sum: { amount: 100 } })
        .mockResolvedValueOnce({ _sum: { amount: 0 } });

      prismaMock.church.findUnique.mockResolvedValue({ name: 'Church', nameAr: 'كنيسة' });

      const result = await service.getDioceseDashboard(churchId);

      expect(result.bestPerforming).toBeDefined();
      expect(result.bestPerforming!.name).toBe('School A');
      expect(result.bestPerforming!.score).toBeGreaterThan(0);
    });

    it('returns empty schools array when church has no schools', async () => {
      setDefaults();

      prismaMock.school.findMany.mockResolvedValue([]);
      prismaMock.church.findUnique.mockResolvedValue({ name: 'Empty Church', nameAr: 'كنيسة فارغة' });

      const result = await service.getDioceseDashboard(churchId);

      expect(result.schools).toEqual([]);
      expect(result.totalSchools).toBe(0);
      expect(result.totalStudents).toBe(0);
      expect(result.avgHealthScore).toBe(0);
      expect(result.bestPerforming).toBeNull();
    });
  });

  // ── getDioceseReport ────────────────────────────────────────────────────

  describe('getDioceseReport', () => {
    it('returns aggregated stats across all churches', async () => {
      setDefaults();

      prismaMock.church.findMany.mockResolvedValue([
        {
          id: 'c1',
          name: 'Church One',
          nameAr: 'كنيسة واحد',
          schools: [
            { id: 'sch-1', name: 'School A', nameAr: 'أ', slug: 'a', isActive: true, createdAt: new Date() },
          ],
        },
      ]);

      // For sch-1:
      prismaMock.student.count.mockResolvedValue(15);
      prismaMock.userRole.count.mockResolvedValue(4);

      // This-week sessions
      prismaMock.attendanceSession.findMany
        .mockResolvedValueOnce([
          { id: 's1', attendanceRecords: [{ status: 'present' }, { status: 'late' }] },
        ])
        // Last-week sessions
        .mockResolvedValueOnce([]);

      prismaMock.assessmentSubmission.count.mockResolvedValue(0);
      prismaMock.studentBadge.count.mockResolvedValue(2);

      // At-risk: nobody
      prismaMock.$queryRaw.mockResolvedValue([]);

      const result = await service.getDioceseReport();

      expect(result.generatedAt).toBeInstanceOf(Date);
      expect(result.summary.totalChurches).toBe(1);
      expect(result.summary.totalSchools).toBe(1);
      expect(result.summary.totalStudents).toBe(15);
      expect(result.summary.totalServants).toBe(4);
      expect(typeof result.summary.avgAttendance).toBe('number');
      expect(typeof result.summary.dioceseHealthScore).toBe('number');
      expect(result.schools).toHaveLength(1);
      expect(result.schools[0].churchName).toBe('Church One');
      expect(result.schools[0].schoolName).toBe('School A');
      expect(result.schools[0].badgesThisWeek).toBe(2);
    });

    it('filters by churchId when provided', async () => {
      setDefaults();

      prismaMock.church.findMany.mockResolvedValue([
        {
          id: 'c1',
          name: 'Filtered Church',
          nameAr: 'كنيسة',
          schools: [],
        },
      ]);

      const result = await service.getDioceseReport('c1');

      expect(prismaMock.church.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'c1' }),
        }),
      );
      expect(result.summary.totalChurches).toBe(1);
      expect(result.summary.totalSchools).toBe(0);
    });

    it('flags schools with health score below 60 as needing attention', async () => {
      setDefaults();

      prismaMock.church.findMany.mockResolvedValue([
        {
          id: 'c1',
          name: 'Church',
          nameAr: 'كنيسة',
          schools: [
            { id: 'sch-1', name: 'Struggling School', nameAr: 'مدرسة', slug: 'struggling', isActive: true, createdAt: new Date() },
          ],
        },
      ]);

      // School stats that will yield a low health score:
      prismaMock.student.count.mockResolvedValue(10);
      prismaMock.userRole.count.mockResolvedValue(0); // no servants

      // 0% attendance this week
      prismaMock.attendanceSession.findMany
        .mockResolvedValueOnce([
          { id: 's1', attendanceRecords: [{ status: 'absent' }, { status: 'absent' }] },
        ])
        .mockResolvedValueOnce([]);

      prismaMock.assessmentSubmission.count.mockResolvedValue(5); // pending grading => reduces score
      prismaMock.studentBadge.count.mockResolvedValue(0);

      // 2 at-risk students
      prismaMock.$queryRaw.mockResolvedValue([{ school_id: 'sch-1', n: 2 }]);

      const result = await service.getDioceseReport();

      expect(result.schools[0].studentsAtRisk).toBe(2);
      expect(result.needsAttention.length).toBeGreaterThanOrEqual(1);
      expect(result.needsAttention[0].schoolName).toBe('Struggling School');
      expect(result.needsAttention[0].score).toBeLessThan(60);
    });
  });

  // ── at-risk batching (diocese reports) ──────────────────────────────────

  describe('diocese at-risk count', () => {
    /** The SQL text and the school ids bound into a $queryRaw tagged-template call. */
    function rawCall(i = 0) {
      const [strings, ...values] = prismaMock.$queryRaw.mock.calls[i];
      const sql = (strings as string[]).join('?');
      const ids = values.flatMap((v: any) => (v && Array.isArray(v.values) ? v.values : [v]));
      return { sql, ids };
    }

    const twoChurches = [
      { id: 'c1', name: 'A', nameAr: 'أ', schools: [
        { id: 'sch-1', name: 'One', nameAr: '1', slug: 'one', isActive: true, createdAt: new Date() },
        { id: 'sch-2', name: 'Two', nameAr: '2', slug: 'two', isActive: true, createdAt: new Date() },
      ] },
      { id: 'c2', name: 'B', nameAr: 'ب', schools: [
        { id: 'sch-3', name: 'Three', nameAr: '3', slug: 'three', isActive: true, createdAt: new Date() },
      ] },
    ];

    it('getDioceseReport counts at-risk students for every school in one query, not one per student', async () => {
      setDefaults();
      prismaMock.church.findMany.mockResolvedValue(twoChurches);
      prismaMock.student.count.mockResolvedValue(300);
      // Mixed fixture, as the SQL classifies it per school:
      //   sch-1: one student with 3 absent (at risk), one with only 2 absent records (not), one with 2 absent + 1 present (not)
      //   sch-2: two students with 3 absent; sch-3: nobody, so it is missing from the result rows
      prismaMock.$queryRaw.mockResolvedValue([{ school_id: 'sch-1', n: 1 }, { school_id: 'sch-2', n: 2 }]);

      const result = await service.getDioceseReport();

      expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prismaMock.attendanceRecord.findMany).not.toHaveBeenCalled();
      expect(prismaMock.student.findMany).not.toHaveBeenCalled();
      const { sql, ids } = rawCall();
      expect(ids).toEqual(['sch-1', 'sch-2', 'sch-3']);
      // Same definition as the old per-student loop: last 3 records by createdAt, exactly 3, all 'absent',
      // non-deleted students only, no session soft-delete or type filter.
      expect(sql).toMatch(/ROW_NUMBER\(\) OVER \(PARTITION BY ar\.student_id ORDER BY ar\.created_at DESC, ar\.id DESC\)/);
      expect(sql).toMatch(/rn <= 3/);
      expect(sql).toMatch(/HAVING COUNT\(\*\) = 3 AND BOOL_AND\(t\.status = 'absent'\)/);
      expect(sql).toMatch(/s\.deleted_at IS NULL/);
      expect(sql).not.toMatch(/attendance_sessions/);

      const bySchool = Object.fromEntries(result.schools.map((s: any) => [s.schoolId, s.studentsAtRisk]));
      expect(bySchool).toEqual({ 'sch-1': 1, 'sch-2': 2, 'sch-3': 0 });
      expect(result.summary.totalAtRisk).toBe(3);
      expect(result.schools.find((s: any) => s.schoolId === 'sch-2')!.signals).toContain('2 students at risk');
    });

    it('getDioceseReport skips the query when there are no schools', async () => {
      setDefaults();
      prismaMock.church.findMany.mockResolvedValue([{ id: 'c1', name: 'A', nameAr: 'أ', schools: [] }]);

      await service.getDioceseReport();

      expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
    });

    it('getDioceseDashboard uses the same single batched query', async () => {
      setDefaults();
      prismaMock.school.findMany.mockResolvedValue(twoChurches[0].schools);
      prismaMock.$queryRaw.mockResolvedValue([{ school_id: 'sch-2', n: 4 }]);

      const result = await service.getDioceseDashboard(churchId);

      expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
      expect(rawCall().ids).toEqual(['sch-1', 'sch-2']);
      expect(prismaMock.attendanceRecord.findMany).not.toHaveBeenCalled();
      expect(result.schools.map((s: any) => s.atRiskStudents)).toEqual([0, 4]);
      expect(result.totalAtRisk).toBe(4);
    });
  });

  // ── getLiturgicalEngagementReport ───────────────────────────────────────

  describe('getLiturgicalEngagementReport', () => {
    it('returns season stats and monthly breakdown', async () => {
      setDefaults();

      // Counts and status groups all return empty by default from setDefaults
      prismaMock.xPTransaction.aggregate.mockResolvedValue({ _sum: { amount: 0 } });

      const result = await service.getLiturgicalEngagementReport(schoolId);

      expect(result.seasons).toBeDefined();
      expect(result.seasons.length).toBe(7);
      expect(result.monthly).toBeDefined();
      expect(result.monthly.length).toBe(12);

      // Each season should have expected shape
      for (const season of result.seasons) {
        expect(season).toHaveProperty('key');
        expect(season).toHaveProperty('labelEn');
        expect(season).toHaveProperty('labelAr');
        expect(season).toHaveProperty('sessions');
        expect(season).toHaveProperty('attendanceRate');
        expect(season).toHaveProperty('xpEarned');
        expect(typeof season.attendanceRate).toBe('number');
      }

      // Each monthly entry should have expected shape
      for (const m of result.monthly) {
        expect(m).toHaveProperty('month');
        expect(m).toHaveProperty('rate');
        expect(m).toHaveProperty('sessions');
      }
    });

    it('derives season and monthly figures from counts and status groups instead of loading records', async () => {
      setDefaults();
      const isMonthly = (where: any) => where?.type === 'class';
      prismaMock.attendanceSession.count.mockImplementation(({ where }: any) => Promise.resolve(isMonthly(where) ? 2 : 5));
      prismaMock.attendanceRecord.groupBy.mockImplementation(({ where }: any) => Promise.resolve(
        isMonthly(where.attendanceSession)
          ? [{ status: 'present', _count: { _all: 3 } }, { status: 'absent', _count: { _all: 1 } }]
          : [
              { status: 'present', _count: { _all: 6 } },
              { status: 'late', _count: { _all: 2 } },
              { status: 'absent', _count: { _all: 2 } },
              { status: 'excused', _count: { _all: 4 } },
            ],
      ));
      prismaMock.attendanceRecord.count.mockResolvedValue(7);
      prismaMock.xPTransaction.aggregate.mockResolvedValue({ _sum: { amount: 40 } });

      const result = await service.getLiturgicalEngagementReport(schoolId);

      expect(prismaMock.attendanceSession.findMany).not.toHaveBeenCalled();
      expect(prismaMock.attendanceRecord.findMany).not.toHaveBeenCalled();
      // 7 seasons + 12 months
      expect(prismaMock.attendanceSession.count).toHaveBeenCalledTimes(19);
      expect(prismaMock.attendanceRecord.groupBy).toHaveBeenCalledTimes(19);
      expect(prismaMock.attendanceRecord.count).toHaveBeenCalledTimes(7);

      const season = result.seasons[0];
      expect(season.sessions).toBe(5);
      expect(season.totalRecords).toBe(14); // every status, excused included
      expect(season.present).toBe(8); // present + late
      expect(season.attendanceRate).toBe(80); // 8 / (6 + 2 + 2); excused is not decided
      expect(season.liturgyCount).toBe(7);
      expect(season.xpEarned).toBe(40);

      expect(result.monthly.every((m: any) => m.sessions === 2 && m.rate === 75)).toBe(true);

      // Season filters: same window, no type filter; the liturgy count filters attendedLiturgy: true.
      const seasonCountWhere = prismaMock.attendanceSession.count.mock.calls
        .map((c: any[]) => c[0].where)
        .find((w: any) => !isMonthly(w));
      expect(seasonCountWhere).toEqual({ schoolId, scheduledDate: { gte: expect.any(Date), lte: expect.any(Date) }, deletedAt: null });
      expect(prismaMock.attendanceRecord.count.mock.calls[0][0].where).toEqual({ attendedLiturgy: true, attendanceSession: seasonCountWhere });
      expect(prismaMock.attendanceRecord.groupBy.mock.calls[0][0]).toEqual(
        expect.objectContaining({ by: ['status'], _count: { _all: true } }),
      );

      // Monthly windows: class sessions, local month start to the last day at 00:00 inclusive, oldest first.
      const monthWheres = prismaMock.attendanceSession.count.mock.calls.map((c: any[]) => c[0].where).filter(isMonthly);
      expect(monthWheres).toHaveLength(12);
      const now = new Date();
      const last = monthWheres[11].scheduledDate;
      expect(last.gte).toEqual(new Date(now.getFullYear(), now.getMonth(), 1));
      expect(last.lte).toEqual(new Date(now.getFullYear(), now.getMonth() + 1, 0));
      for (let i = 1; i < 12; i++) {
        expect(monthWheres[i].scheduledDate.gte.getTime()).toBeGreaterThan(monthWheres[i - 1].scheduledDate.gte.getTime());
      }
      expect(result.monthly[11].month).toBe(last.gte.toLocaleString('en-US', { month: 'short', year: '2-digit' }));
    });
  });
});
