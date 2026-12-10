import { Test, TestingModule } from '@nestjs/testing';
import { ParentsService, STUDENT_SELF } from './parents.service';
import { PrismaService } from '../../database/prisma.service';
import { HymnLearningService } from '../curriculum/hymn-learning.service';
import { AuditService } from '../audit/audit.service';
import { ChildLinkThrottleService } from './child-link-throttle.service';

describe('ParentsService getCurrentLesson', () => {
  let service: ParentsService;
  let prisma: any;

  const studentId = 'stu-1';
  const userId = 'parent-1';
  const schoolId = 'school-1';
  const academicYearId = 'ay-1';

  const student = { id: studentId, schoolId, levelId: 'level-1' };
  const academicYear = {
    id: academicYearId,
    startDate: new Date('2026-01-01T00:00:00Z'),
    endDate: new Date('2026-12-31T00:00:00Z'),
  };

  const prismaMock = {
    user: {
      findUnique: jest.fn(),
    },
    student: {
      findUnique: jest.fn(),
    },
    studentParent: {
      findUnique: jest.fn(),
    },
    academicYear: {
      findFirst: jest.fn(),
    },
    curriculumAllocation: {
      findFirst: jest.fn(),
    },
    level: {
      findUnique: jest.fn(),
    },
    subjectItemLevel: {
      findMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ParentsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: AuditService, useValue: { log: jest.fn() } },
        ChildLinkThrottleService,
        {
          provide: HymnLearningService,
          useValue: {
            getStudentHymnMap: jest.fn().mockResolvedValue([]),
            getDueForReview: jest.fn().mockResolvedValue([]),
            getStudentStats: jest.fn().mockResolvedValue(null),
          },
        },
      ],
    }).compile();

    service = module.get(ParentsService);
    prisma = prismaMock;
    prisma.user.findUnique.mockResolvedValue({ id: userId, email: 'p@x.com' });
    prisma.student.findUnique.mockResolvedValue(student);
    prisma.studentParent.findUnique.mockResolvedValue({ id: 'link-1' });
    prisma.academicYear.findFirst.mockResolvedValue(academicYear);
  });

  it('queries allocations allowing active AND published statuses', async () => {
    prisma.curriculumAllocation.findFirst.mockResolvedValue({
      lesson: {
        id: 'l-1', title: 'Hymn 1', sessions: [],
        level: { number: 1, name: 'Level 1' },
        subject: {},
      },
      subject: {},
    });

    await service.getCurrentLesson(studentId, userId);

    const where = prisma.curriculumAllocation.findFirst.mock.calls[0][0].where;
    expect(where.academicYearId).toBe(academicYearId);
    expect(where.levelId).toBe('level-1');
    // Should match the statuses the app actually writes (published/active), NOT a phantom 'active'-only filter.
    expect(where.status).toEqual({ in: ['active', 'published'] });
  });

  it('returns null when no current allocation exists', async () => {
    prisma.curriculumAllocation.findFirst.mockResolvedValue(null);
    prisma.level.findUnique.mockResolvedValue({ number: 1, name: 'Level 1' });
    prisma.subjectItemLevel.findMany.mockResolvedValue([]);

    const result = await service.getCurrentLesson(studentId, userId);

    expect(result).toBeNull();
  });
});
describe('ParentsService.logLiturgy re-filing after a rejection', () => {
  let service: ParentsService;
  let prisma: any;

  const prismaMock = {
    user: { findUnique: jest.fn() },
    student: { findFirst: jest.fn(), findUnique: jest.fn() },
    studentParent: { findUnique: jest.fn() },
    familyLiturgy: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ParentsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: AuditService, useValue: { log: jest.fn() } },
        ChildLinkThrottleService,
        { provide: HymnLearningService, useValue: {} },
      ],
    }).compile();
    service = module.get<ParentsService>(ParentsService);
    prisma = module.get(PrismaService);
    jest.clearAllMocks();
    // Parent link verified.
    prisma.studentParent.findUnique.mockResolvedValue({ id: 'link1' });
    // logLiturgy looks up the student's schoolId directly (separately from
    // the parent-link check above) to stamp onto the FamilyLiturgy row.
    prisma.student.findUnique.mockResolvedValue({ schoolId: 'school-1' });
    prisma.familyLiturgy.update.mockImplementation(({ data }: any) =>
      Promise.resolve({ id: 'fl1', date: new Date('2026-08-23'), ...data }),
    );
    prisma.familyLiturgy.create.mockImplementation(({ data }: any) =>
      Promise.resolve({ id: 'fl-new', ...data }),
    );
  });

  // (studentId, date) is unique. Rejection no longer deletes the row, so without this the
  // rejected date would be blocked forever and a mistaken rejection uncorrectable.
  it('re-opens a rejected claim instead of rejecting the date forever', async () => {
    prisma.familyLiturgy.findUnique.mockResolvedValue({
      id: 'fl1', status: 'rejected', rejectionReason: 'wrong date',
    });

    const res: any = await service.logLiturgy('stu-1', '2026-08-23', 'I was there', 'parent-1');

    expect(res.status).toBe('pending');
    expect(res.reopened).toBe(true);
    const data = prisma.familyLiturgy.update.mock.calls[0][0].data;
    expect(data.rejectionReason).toBeNull();
    expect(data.rejectedAt).toBeNull();
    expect(data.rejectedBy).toBeNull();
    expect(prisma.familyLiturgy.create).not.toHaveBeenCalled();
  });

  it('still refuses a duplicate of a pending claim', async () => {
    prisma.familyLiturgy.findUnique.mockResolvedValue({ id: 'fl1', status: 'pending' });
    await expect(
      service.logLiturgy('stu-1', '2026-08-23', undefined, 'parent-1'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('still refuses a duplicate of a verified claim', async () => {
    prisma.familyLiturgy.findUnique.mockResolvedValue({ id: 'fl1', status: 'verified' });
    await expect(
      service.logLiturgy('stu-1', '2026-08-23', undefined, 'parent-1'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('creates a fresh claim when the date is free', async () => {
    prisma.familyLiturgy.findUnique.mockResolvedValue(null);
    const res: any = await service.logLiturgy('stu-1', '2026-08-23', undefined, 'parent-1');
    expect(res.reopened).toBe(false);
    expect(prisma.familyLiturgy.create).toHaveBeenCalled();
  });

  it('lets the student file for themselves via the STUDENT_SELF sentinel', async () => {
    prisma.familyLiturgy.findUnique.mockResolvedValue(null);
    // No parent link is consulted at all in this path.
    prisma.studentParent.findUnique.mockResolvedValue(null);

    const res: any = await service.logLiturgy('stu-1', '2026-08-23', undefined, STUDENT_SELF);

    expect(res.status).toBe('pending');
    expect(prisma.studentParent.findUnique).not.toHaveBeenCalled();
  });
});

describe('ParentsService assessments integrity', () => {
  let service: ParentsService;

  const prismaMock = {
    assessmentSubmission: { findMany: jest.fn(), create: jest.fn() },
    assessment: { findUnique: jest.fn() },
    student: { findUnique: jest.fn() },
    grade: { create: jest.fn() },
    $transaction: jest.fn(async (fn: any) => fn(prismaMock)),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ParentsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: AuditService, useValue: { log: jest.fn() } },
        ChildLinkThrottleService,
        { provide: HymnLearningService, useValue: {} },
      ],
    }).compile();
    service = module.get(ParentsService);
    jest.spyOn(service as any, 'verifyParent').mockResolvedValue(undefined);
  });

  const submission = (over: any = {}) => ({
    id: 's', assessmentId: 'a1', status: 'assigned', submissionType: 'assigned', attemptNumber: 1,
    createdAt: new Date('2026-01-01'),
    assessment: { id: 'a1', title: 'Quiz', titleAr: null, totalPoints: 10, passingScore: 6, subject: null },
    grades: [], ...over,
  });

  describe('getChildAssessments', () => {
    it('lists one entry per assessment, preferring the finished record, and scores it from the overall grade', async () => {
      prismaMock.assessmentSubmission.findMany.mockResolvedValue([
        submission({ id: 'pending', createdAt: new Date('2026-03-01') }),
        submission({
          id: 'done', status: 'completed',
          grades: [
            { questionId: 'q1', score: 4, maxScore: 5, gradedAt: new Date() },
            { questionId: null, score: 8, maxScore: 10, gradedAt: new Date() },
          ],
        }),
      ]);

      const out = await service.getChildAssessments('stu-1', 'parent-1');

      expect(prismaMock.assessmentSubmission.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { studentId: 'stu-1', status: { not: 'superseded' } } }),
      );
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ id: 'done', status: 'completed', score: 8, maxScore: 10, percentage: 80, passed: true });
    });

    it('keeps the parent\'s own home-practice reports as separate entries instead of competing with the assignment', async () => {
      prismaMock.assessmentSubmission.findMany.mockResolvedValue([
        submission({ id: 'report', status: 'graded', submissionType: 'parent_report', createdAt: new Date('2026-04-01'), grades: [{ questionId: null, score: 5, maxScore: 10 }] }),
        submission({ id: 'assignment', status: 'assigned' }),
      ]);

      const out = await service.getChildAssessments('stu-1', 'parent-1');

      expect(out.map((o: any) => o.id)).toEqual(['report', 'assignment']);
    });
  });

  describe('reportHomeAssessment', () => {
    const published = { id: 'a1', totalPoints: 10, passingScore: 6, title: 'Quiz', schoolId: 'school-1', status: 'published', deletedAt: null };

    it.each([
      ['an assessment from another school', { ...published, schoolId: 'other' }],
      ['an unpublished assessment', { ...published, status: 'draft' }],
      ['a deleted assessment', { ...published, deletedAt: new Date() }],
      ['an assessment that does not exist', null],
    ])('refuses %s', async (_label, assessment) => {
      prismaMock.assessment.findUnique.mockResolvedValue(assessment);
      prismaMock.student.findUnique.mockResolvedValue({ schoolId: 'school-1' });

      await expect(service.reportHomeAssessment('stu-1', 'a1', 5, undefined, 'parent-1')).rejects.toThrow('Assessment not found');
      expect(prismaMock.assessmentSubmission.create).not.toHaveBeenCalled();
    });

    it('records a report for a published assessment in the child\'s school', async () => {
      prismaMock.assessment.findUnique.mockResolvedValue(published);
      prismaMock.student.findUnique.mockResolvedValue({ schoolId: 'school-1' });
      prismaMock.assessmentSubmission.create.mockResolvedValue({ id: 'new' });

      const res = await service.reportHomeAssessment('stu-1', 'a1', 7, 'went well', 'parent-1');

      expect(prismaMock.assessmentSubmission.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ submissionType: 'parent_report', status: 'graded' }) }),
      );
      expect(res).toMatchObject({ id: 'new', score: 7, percentage: 70, passed: true });
    });
  });
});

describe('ParentsService.getChildHome', () => {
  let service: ParentsService;
  let prisma: any;
  let hymnLearning: any;

  const studentId = 'stu-1';
  const userId = 'parent-1';

  const prismaMock = {
    user: { findUnique: jest.fn() },
    student: { findUnique: jest.fn(), findFirst: jest.fn() },
    studentParent: { findUnique: jest.fn() },
    xPTransaction: { aggregate: jest.fn(), findMany: jest.fn() },
    studentBadge: { findMany: jest.fn() },
    attendanceRecord: { count: jest.fn(), findMany: jest.fn() },
    curriculumAllocation: { findMany: jest.fn() },
    assessmentSubmission: { findMany: jest.fn() },
    studentSubjectPass: { findMany: jest.fn() },
    assessment: { findMany: jest.fn() },
    hymnPracticeSession: { findMany: jest.fn() },
  };

  const subj = (id: string) => ({ id, name: `Subject ${id}`, nameAr: `مادة ${id}` });

  beforeEach(async () => {
    jest.clearAllMocks();
    hymnLearning = {
      getStudentHymnMap: jest.fn().mockResolvedValue([
        { subject: { id: 's1', name: 'Subject s1' }, progress: { masteryStatus: 'mastered' } },
        { subject: { id: 's1', name: 'Subject s1' }, progress: { masteryStatus: 'learning' } },
        { subject: { id: 's2', name: 'Subject s2' }, progress: null },
      ]),
      getDueForReview: jest.fn().mockResolvedValue([{ id: 'r1' }, { id: 'r2' }]),
      getStudentStats: jest.fn().mockResolvedValue({ learned: 1 }),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ParentsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: AuditService, useValue: { log: jest.fn() } },
        ChildLinkThrottleService,
        { provide: HymnLearningService, useValue: hymnLearning },
      ],
    }).compile();
    service = module.get(ParentsService);
    prisma = prismaMock;

    prisma.user.findUnique.mockResolvedValue({ id: userId, email: 'p@x.com' });
    prisma.studentParent.findUnique.mockResolvedValue({ id: 'link-1' });
    prisma.student.findUnique.mockResolvedValue({
      id: studentId, schoolId: 'school-1', levelId: 'level-1',
      firstName: 'A', lastName: 'B', firstNameAr: null, lastNameAr: null,
      photoUrl: null, studentCode: 'S1',
      level: { id: 'level-1', number: 1, name: 'Level 1' },
      group: { id: 'g1', name: 'Group 1' },
    });
    prisma.xPTransaction.aggregate.mockResolvedValue({ _sum: { amount: 250 } });
    prisma.xPTransaction.findMany.mockResolvedValue([]);
    prisma.studentBadge.findMany.mockResolvedValue([]);
    // present count first, total count second (distinguished by where.status)
    prisma.attendanceRecord.count.mockImplementation(({ where }: any) =>
      Promise.resolve(where.status === 'present' ? 3 : 4),
    );
    // Allocations in orderIndex order, with a duplicate subject and one
    // allocation without a subject.
    prisma.curriculumAllocation.findMany.mockResolvedValue([
      { subjectId: 's1', subject: subj('s1') },
      { subjectId: 's2', subject: subj('s2') },
      { subjectId: 's1', subject: subj('s1') },
      { subjectId: 'sx', subject: null },
      { subjectId: 's3', subject: subj('s3') },
      { subjectId: 's4', subject: subj('s4') },
    ]);
    prisma.assessmentSubmission.findMany.mockResolvedValue([
      // a1 (subject s1) passed with 60%
      { assessmentId: 'a1', grades: [{ score: 6, maxScore: 10 }] },
      // a3 (subject s3) failed with 40%
      { assessmentId: 'a3', grades: [{ score: 4, maxScore: 10 }] },
    ]);
    // s4 was passed manually by a servant
    prisma.studentSubjectPass.findMany.mockResolvedValue([{ subjectItem: { subjectId: 's4' } }]);
    prisma.assessment.findMany.mockResolvedValue([
      { id: 'a1', subjectId: 's1' },
      { id: 'a1b', subjectId: 's1' },
      { id: 'a2', subjectId: 's2' },
      { id: 'a3', subjectId: 's3' },
    ]);
    prisma.hymnPracticeSession.findMany.mockResolvedValue([
      {
        servantRating: 4, servantNote: 'Nice',
        servantReviewedAt: new Date('2026-12-01T00:00:00Z'),
        lesson: { title: 'Hymn A', titleAr: null },
      },
    ]);
  });

  it('builds the journey from one batched assessment query, keeping allocation order', async () => {
    const res = await service.getChildHome(studentId, userId);

    expect(res.journey.map((j: any) => [j.id, j.status])).toEqual([
      ['s1', 'completed'],
      ['s2', 'current'],
      ['s3', 'upcoming'],
      ['s4', 'completed'],
    ]);
    expect(prisma.assessment.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.assessment.findMany).toHaveBeenCalledWith({
      where: { subjectId: { in: ['s1', 's2', 's3', 's4'] } },
      select: { id: true, subjectId: true },
    });
  });

  it('counts attendance in the database with the liturgy-excluding filter', async () => {
    const res = await service.getChildHome(studentId, userId);

    expect(res.attendance).toEqual({ present: 3, total: 4, rate: 75 });
    const sessionWhere = {
      deletedAt: null,
      OR: [{ notes: null }, { notes: { not: 'liturgy' } }],
    };
    expect(prisma.attendanceRecord.count).toHaveBeenCalledWith({
      where: { studentId, attendanceSession: sessionWhere, status: 'present' },
    });
    expect(prisma.attendanceRecord.count).toHaveBeenCalledWith({
      where: { studentId, attendanceSession: sessionWhere },
    });
    // The old unused full-history fetch is gone.
    expect(prisma.attendanceRecord.findMany).not.toHaveBeenCalled();
  });

  it('returns xp, mastery and servant feedback', async () => {
    const res = await service.getChildHome(studentId, userId);

    expect(res.xp).toEqual({ total: 250, level: 3, inCurrentLevel: 50, toNextLevel: 50 });
    expect(res.mastery).toEqual({
      stats: { learned: 1 },
      dueReviewCount: 2,
      bySubject: [
        { subjectId: 's1', subjectName: 'Subject s1', total: 2, learned: 1, inProgress: 1, notStarted: 0 },
        { subjectId: 's2', subjectName: 'Subject s2', total: 1, learned: 0, inProgress: 0, notStarted: 1 },
      ],
    });
    expect(res.recentFeedback).toEqual([
      { hymnTitle: 'Hymn A', servantRating: 4, servantNote: 'Nice', reviewedAt: new Date('2026-12-01T00:00:00Z') },
    ]);
  });

  it('falls back instead of failing when hymn learning or feedback queries fail', async () => {
    hymnLearning.getStudentHymnMap.mockRejectedValue(new Error('boom'));
    prisma.hymnPracticeSession.findMany.mockRejectedValue(new Error('boom'));

    const res = await service.getChildHome(studentId, userId);

    expect(res.mastery).toEqual({ stats: null, dueReviewCount: 0, bySubject: [] });
    expect(res.recentFeedback).toEqual([]);
    expect(res.journey).toHaveLength(4);
  });

  it('skips the level-gated queries when the student has no level', async () => {
    prisma.student.findUnique.mockResolvedValue({
      id: studentId, schoolId: 'school-1', levelId: null, level: null, group: null,
    });

    const res = await service.getChildHome(studentId, userId);

    expect(res.journey).toEqual([]);
    expect(prisma.curriculumAllocation.findMany).not.toHaveBeenCalled();
    expect(prisma.assessmentSubmission.findMany).not.toHaveBeenCalled();
    expect(prisma.studentSubjectPass.findMany).not.toHaveBeenCalled();
    expect(prisma.assessment.findMany).not.toHaveBeenCalled();
  });

  it('checks the parent link before reading any child data', async () => {
    prisma.studentParent.findUnique.mockResolvedValue(null);
    prisma.student.findFirst.mockResolvedValue(null);

    await expect(service.getChildHome(studentId, userId)).rejects.toThrow('You are not a parent of this student');
    expect(prisma.student.findUnique).not.toHaveBeenCalled();
    expect(prisma.xPTransaction.aggregate).not.toHaveBeenCalled();
    expect(hymnLearning.getStudentHymnMap).not.toHaveBeenCalled();
  });
});
