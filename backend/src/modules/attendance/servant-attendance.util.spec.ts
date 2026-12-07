import {
  computeServantStats,
  needsCheckIn,
  isExpectedServant,
  missedClassesPhraseAr,
  resolveAssignmentGroupIds,
  RECORDABLE_ROLE_NAMES,
  SERVANT_ROLE_NAMES,
  ServantRecordLite,
  ServantStats,
  ServantStatus,
} from './servant-attendance.util';

const now = new Date('2026-12-06');
const DAY = 24 * 3600 * 1000;
const daysAgo = (n: number) => new Date(now.getTime() - n * DAY);
const rec = (status: ServantStatus, ageDays: number): ServantRecordLite => ({
  status,
  sessionDate: daysAgo(ageDays),
});

describe('constants', () => {
  it('RECORDABLE_ROLE_NAMES adds priest to the servant roles', () => {
    expect([...SERVANT_ROLE_NAMES]).toEqual(['servant', 'group_leader', 'level_leader']);
    expect([...RECORDABLE_ROLE_NAMES]).toEqual(['servant', 'group_leader', 'level_leader', 'priest']);
  });
});

describe('computeServantStats', () => {
  it('rate ignores excused and unrecorded', () => {
    const s = computeServantStats(
      [rec('present', 1), rec('late', 2), rec('absent', 3), rec('excused', 4)],
      now,
    );
    expect(s.rate).toBe(67);
    expect(s.counted).toBe(3);
    expect(s.attended).toBe(2);
  });

  it('rate is null with no countable records', () => {
    const s = computeServantStats([rec('excused', 1), rec('excused', 8)], now);
    expect(s.rate).toBeNull();
    expect(s.counted).toBe(0);
  });

  it('records older than 12 weeks are excluded from rate but counted in recordCount', () => {
    const s = computeServantStats(
      [rec('present', 7), rec('absent', 12 * 7 + 1), rec('absent', 200)],
      now,
    );
    expect(s.rate).toBe(100);
    expect(s.counted).toBe(1);
    expect(s.recordCount).toBe(3);
  });

  it('streak counts consecutive newest absences, skipping excused', () => {
    // newest -> oldest: absent, excused, absent, present
    const s = computeServantStats(
      [rec('present', 30), rec('absent', 20), rec('excused', 10), rec('absent', 1)],
      now,
    );
    expect(s.missedStreak).toBe(2);
  });

  it('a newer present resets the streak', () => {
    // newest -> oldest: present, absent, absent
    const s = computeServantStats([rec('absent', 20), rec('absent', 10), rec('present', 1)], now);
    expect(s.missedStreak).toBe(0);
  });

  it('lastAbsentAt and lastAttendedAt are the newest of each', () => {
    const s = computeServantStats(
      [rec('present', 30), rec('absent', 25), rec('late', 5), rec('absent', 3), rec('present', 40)],
      now,
    );
    expect(s.lastAbsentAt).toEqual(daysAgo(3));
    expect(s.lastAttendedAt).toEqual(daysAgo(5));
  });

  it('returns nulls and zeros for no records', () => {
    expect(computeServantStats([], now)).toEqual({
      rate: null,
      attended: 0,
      counted: 0,
      recordCount: 0,
      lastAttendedAt: null,
      lastAbsentAt: null,
      missedStreak: 0,
    });
  });
});

describe('needsCheckIn', () => {
  const stats = (over: Partial<ServantStats>): ServantStats => ({
    rate: 0,
    attended: 0,
    counted: 2,
    recordCount: 2,
    lastAttendedAt: null,
    lastAbsentAt: daysAgo(3),
    missedStreak: 2,
    ...over,
  });

  it('true at streak 2 with recent absence and no follow-up', () => {
    expect(needsCheckIn(stats({}), null, now)).toBe(true);
  });

  it('false at streak 1', () => {
    expect(needsCheckIn(stats({ missedStreak: 1 }), null, now)).toBe(false);
  });

  it('false when absence older than 6 weeks', () => {
    expect(needsCheckIn(stats({ lastAbsentAt: daysAgo(6 * 7 + 1) }), null, now)).toBe(false);
  });

  it('false when follow-up date >= lastAbsentAt', () => {
    expect(needsCheckIn(stats({}), daysAgo(3), now)).toBe(false);
    expect(needsCheckIn(stats({}), daysAgo(1), now)).toBe(false);
  });

  it('true again when a new absence is after the follow-up', () => {
    expect(needsCheckIn(stats({ lastAbsentAt: daysAgo(1) }), daysAgo(5), now)).toBe(true);
  });

  it('false when there is no lastAbsentAt', () => {
    expect(needsCheckIn(stats({ lastAbsentAt: null }), null, now)).toBe(false);
  });
});

describe('isExpectedServant', () => {
  const session = { groupId: 'g1', levelId: 'l1', gradeId: 'gr1', ownerTeachingGender: null };

  it('group match required', () => {
    expect(isExpectedServant({ groupIds: ['g1'] }, { groupId: 'g1' })).toBe(true);
    expect(isExpectedServant({ groupIds: ['g1'] }, { groupId: 'g2' })).toBe(false);
  });

  it('level must be equal only when both set', () => {
    expect(isExpectedServant({ groupIds: ['g1'], levelId: null }, session)).toBe(true);
    expect(isExpectedServant({ groupIds: ['g1'], levelId: 'l1' }, session)).toBe(true);
    expect(isExpectedServant({ groupIds: ['g1'], levelId: 'l2' }, session)).toBe(false);
    expect(isExpectedServant({ groupIds: ['g1'], levelId: 'l2' }, { groupId: 'g1', levelId: null })).toBe(true);
  });

  it('same for grade', () => {
    expect(isExpectedServant({ groupIds: ['g1'], gradeId: null }, session)).toBe(true);
    expect(isExpectedServant({ groupIds: ['g1'], gradeId: 'gr1' }, session)).toBe(true);
    expect(isExpectedServant({ groupIds: ['g1'], gradeId: 'gr2' }, session)).toBe(false);
    expect(isExpectedServant({ groupIds: ['g1'], gradeId: 'gr2' }, { groupId: 'g1', gradeId: null })).toBe(true);
  });

  it('owner male excludes female servant, allows both/unset', () => {
    const s = { groupId: 'g1', ownerTeachingGender: 'male' };
    expect(isExpectedServant({ groupIds: ['g1'], teachingGender: 'female' }, s)).toBe(false);
    expect(isExpectedServant({ groupIds: ['g1'], teachingGender: 'male' }, s)).toBe(true);
    expect(isExpectedServant({ groupIds: ['g1'], teachingGender: 'both' }, s)).toBe(true);
    expect(isExpectedServant({ groupIds: ['g1'], teachingGender: null }, s)).toBe(true);
    expect(isExpectedServant({ groupIds: ['g1'] }, s)).toBe(true);
  });

  it('owner both/unset allows any servant gender', () => {
    for (const owner of ['both', null, undefined]) {
      const s = { groupId: 'g1', ownerTeachingGender: owner };
      expect(isExpectedServant({ groupIds: ['g1'], teachingGender: 'female' }, s)).toBe(true);
      expect(isExpectedServant({ groupIds: ['g1'], teachingGender: 'male' }, s)).toBe(true);
    }
  });

  it('servant with empty groupIds is never expected', () => {
    expect(isExpectedServant({ groupIds: [] }, { groupId: 'g1' })).toBe(false);
  });
});

describe('resolveAssignmentGroupIds', () => {
  const makePrisma = (rows: any[]) => ({ schoolGrade: { findMany: jest.fn().mockResolvedValue(rows) } });

  it('uses groupId; falls back to grade\'s group; returns [] with neither', async () => {
    const withGroup = makePrisma([]);
    expect(await resolveAssignmentGroupIds(withGroup, { groupId: 'g1' }, 'sch')).toEqual(['g1']);
    expect(withGroup.schoolGrade.findMany).not.toHaveBeenCalled();

    const withGrade = makePrisma([{ groupId: 'g9' }, { groupId: null }]);
    expect(await resolveAssignmentGroupIds(withGrade, { gradeId: 'gr1' }, 'sch')).toEqual(['g9']);
    expect(withGrade.schoolGrade.findMany).toHaveBeenCalledWith({
      where: { schoolId: 'sch', id: 'gr1' },
      select: { groupId: true },
    });

    const neither = makePrisma([]);
    expect(await resolveAssignmentGroupIds(neither, {}, 'sch')).toEqual([]);
    expect(await resolveAssignmentGroupIds(neither, null, 'sch')).toEqual([]);
    expect(neither.schoolGrade.findMany).not.toHaveBeenCalled();
  });

  it('with group and grade, keeps the group only if the grade belongs to it', async () => {
    const prisma = makePrisma([{ groupId: 'g1' }]);
    expect(await resolveAssignmentGroupIds(prisma, { groupId: 'g1', gradeId: 'gr1' }, 'sch')).toEqual(['g1']);
    const mismatch = makePrisma([]);
    expect(await resolveAssignmentGroupIds(mismatch, { groupId: 'g1', gradeId: 'gr1' }, 'sch')).toEqual([]);
  });
});

describe('missedClassesPhraseAr', () => {
  it('uses singular, dual, 3-10 plural and 11+ singular agreement', () => {
    expect(missedClassesPhraseAr(1)).toBe('آخر حصة');
    expect(missedClassesPhraseAr(2)).toBe('آخر حصتين');
    expect(missedClassesPhraseAr(3)).toBe('آخر 3 حصص');
    expect(missedClassesPhraseAr(10)).toBe('آخر 10 حصص');
    expect(missedClassesPhraseAr(11)).toBe('آخر 11 حصة');
    expect(missedClassesPhraseAr(25)).toBe('آخر 25 حصة');
  });
});
