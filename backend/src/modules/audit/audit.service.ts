import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(params: {
    /** Omit for platform-level actions that span schools (super admin). */
    schoolId?: string | null;
    userId?: string;
    action: string;
    entityType: string;
    entityId?: string;
    oldValues?: Record<string, unknown>;
    newValues?: Record<string, unknown>;
    metadata?: Record<string, unknown>;
  }) {
    return this.prisma.auditLog.create({
      data: {
        schoolId: params.schoolId ?? null,
        userId: params.userId,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId,
        oldValues: (params.oldValues as any) || undefined,
        newValues: (params.newValues as any) || undefined,
        metadata: (params.metadata as any) || undefined,
      },
    });
  }

  async findByEntity(entityType: string, entityId: string, limit = 50, schoolId?: string) {
    return this.prisma.auditLog.findMany({
      where: { entityType, entityId, ...(schoolId ? { schoolId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        user: {
          select: { id: true, firstName: true, lastName: true, avatarUrl: true },
        },
      },
    });
  }

  /** Newest-first page of audit entries across all schools. Super admin only (enforced by caller). */
  async list(opts: { action?: string; entityType?: string; userId?: string; page?: number; limit?: number } = {}) {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const page = Math.max(opts.page ?? 1, 1);
    const where = {
      ...(opts.action ? { action: opts.action } : {}),
      ...(opts.entityType ? { entityType: opts.entityType } : {}),
      ...(opts.userId ? { userId: opts.userId } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          user: { select: { id: true, firstName: true, lastName: true, email: true } },
          school: { select: { name: true } },
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items, total, page, limit };
  }
}
