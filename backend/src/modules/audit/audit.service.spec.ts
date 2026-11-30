import { AuditService } from './audit.service';

describe('AuditService.list', () => {
  const prisma: any = { auditLog: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) } };
  const service = new AuditService(prisma);
  beforeEach(() => jest.clearAllMocks());

  it('filters, paginates newest-first and includes actor and school name', async () => {
    await service.list({ action: 'registration.approve', page: 3, limit: 10 });
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { action: 'registration.approve' },
      orderBy: { createdAt: 'desc' },
      skip: 20,
      take: 10,
      include: expect.objectContaining({ school: { select: { name: true } } }),
    }));
  });

  it('caps the page size at 200 and defaults sensibly', async () => {
    await service.list({ limit: 9999 });
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 200 }));
  });

  it('logs platform-level entries without a school', async () => {
    prisma.auditLog.create = jest.fn().mockResolvedValue({});
    await service.log({ userId: 'u1', action: 'x', entityType: 'user' });
    expect(prisma.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ schoolId: null }) });
  });
});
