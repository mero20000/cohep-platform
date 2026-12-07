import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AttendanceController } from './attendance.controller';
import { CreateServantFollowUpDto } from './dto/servant-follow-up.dto';

describe('AttendanceController.resetAutoSeedSuspects', () => {
  const resetSuspectAutoSeeds = jest.fn().mockResolvedValue({ dryRun: true });
  const controller = new AttendanceController({ resetSuspectAutoSeeds } as any, {} as any);
  const body = { schoolId: 'school-B-uuid', dryRun: false, confirm: true };

  beforeEach(() => resetSuspectAutoSeeds.mockClear());

  it('resets the caller\'s own school, not the one named in the body', async () => {
    const req = { user: { schoolId: 'school-A', roles: ['principal'] } };

    await controller.resetAutoSeedSuspects(body, req);

    expect(resetSuspectAutoSeeds).toHaveBeenCalledWith('school-A', expect.any(Object));
  });

  it('lets a super admin name the school', async () => {
    const req = { user: { schoolId: 'school-A', roles: ['super_admin'] } };

    await controller.resetAutoSeedSuspects(body, req);

    expect(resetSuspectAutoSeeds).toHaveBeenCalledWith('school-B-uuid', expect.any(Object));
  });
});

describe('AttendanceController.updateSession', () => {
  it('passes the logged-in user through so Finalize is attributed to them', async () => {
    const updateSession = jest.fn().mockResolvedValue({});
    const controller = new AttendanceController({ updateSession } as any, {} as any);
    const dto = { status: 'completed' } as any;

    await controller.updateSession('sess-1', dto, { user: { id: 'actor-1' } });

    expect(updateSession).toHaveBeenCalledWith('sess-1', dto, { id: 'actor-1' });
  });
});

describe('AttendanceController servant insights routes', () => {
  const insights = {
    getSummary: jest.fn().mockResolvedValue({ viewer: { canFollowUp: true }, servants: [{ servantId: 's1' }] }),
    getHistory: jest.fn().mockResolvedValue({ servant: { id: 's1' } }),
    addFollowUp: jest.fn().mockResolvedValue({ id: 'f1', contactedAt: 'now' }),
    searchRoster: jest.fn().mockResolvedValue([{ id: 's1', name: 'Anna X' }]),
  };
  const controller = new AttendanceController({} as any, insights as any);
  const req = { user: { id: 'viewer', roles: ['group_leader'], schoolId: 'school-1' } };

  beforeEach(() => jest.clearAllMocks());

  it('GET servants/summary passes the user and the group/level filters', async () => {
    await expect(controller.getServantSummary(req, 'g1', 'l1')).resolves.toEqual({ viewer: { canFollowUp: true }, servants: [{ servantId: 's1' }] });
    expect(insights.getSummary).toHaveBeenCalledWith(req.user, { groupId: 'g1', levelId: 'l1' });
  });

  it('GET servants/roster-search passes the user and the query', async () => {
    await expect(controller.searchServantRoster(req, 'ann')).resolves.toEqual([{ id: 's1', name: 'Anna X' }]);
    expect(insights.searchRoster).toHaveBeenCalledWith(req.user, 'ann');
  });

  it('GET servants/roster-search takes the first of a repeated ?q=a&q=b and ignores non-strings', async () => {
    await controller.searchServantRoster(req, ['ann', 'bob'] as any);
    expect(insights.searchRoster).toHaveBeenLastCalledWith(req.user, 'ann');
    await controller.searchServantRoster(req, { x: 'y' } as any);
    expect(insights.searchRoster).toHaveBeenLastCalledWith(req.user, '');
  });

  it('GET servants/roster-search trims and caps q at 100 characters', async () => {
    await controller.searchServantRoster(req, `  ${'a'.repeat(150)}  `);
    expect(insights.searchRoster).toHaveBeenLastCalledWith(req.user, 'a'.repeat(100));
  });

  it('GET servants/roster-search treats a missing q as empty', async () => {
    await controller.searchServantRoster(req, undefined);
    expect(insights.searchRoster).toHaveBeenCalledWith(req.user, '');
  });

  it('GET servants/:id/history passes the user and the servant id', async () => {
    await controller.getServantHistory('s1', req);
    expect(insights.getHistory).toHaveBeenCalledWith(req.user, 's1');
  });

  it('POST servants/:id/follow-ups passes the user, id and note', async () => {
    await expect(controller.addServantFollowUp('s1', { note: 'called' }, req)).resolves.toEqual({ id: 'f1', contactedAt: 'now' });
    expect(insights.addFollowUp).toHaveBeenCalledWith(req.user, 's1', 'called');
  });

  it('declares the static servants routes before the :id routes', () => {
    const proto = AttendanceController.prototype as any;
    const paths = Object.getOwnPropertyNames(proto)
      .filter((n) => n !== 'constructor')
      .map((n) => Reflect.getMetadata('path', proto[n]) as string)
      .filter((p) => typeof p === 'string' && p.startsWith('servants/'));
    expect(paths).toEqual(expect.arrayContaining(['servants/summary', 'servants/roster-search', 'servants/:id/history', 'servants/:id/follow-ups']));
    expect(paths.indexOf('servants/summary')).toBeLessThan(paths.indexOf('servants/:id/history'));
    expect(paths.indexOf('servants/roster-search')).toBeLessThan(paths.indexOf('servants/:id/history'));
  });
});

describe('CreateServantFollowUpDto', () => {
  const check = (note: unknown) => validateSync(plainToInstance(CreateServantFollowUpDto, { note }));

  it('accepts a missing note, a short note and exactly 1000 chars', () => {
    expect(validateSync(plainToInstance(CreateServantFollowUpDto, {}))).toHaveLength(0);
    expect(check('called him')).toHaveLength(0);
    expect(check('x'.repeat(1000))).toHaveLength(0);
  });

  it('rejects a note over 1000 chars or a non-string', () => {
    expect(check('x'.repeat(1001))).not.toHaveLength(0);
    expect(check(42)).not.toHaveLength(0);
  });
});
