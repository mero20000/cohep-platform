import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { AuditService } from '../../modules/audit/audit.service';
import { AUDITED_KEY, AuditedOptions } from '../decorators/audited.decorator';

/** Writes an audit entry after any handler marked with @Audited(...) succeeds. Best-effort. */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const options = this.reflector.get<AuditedOptions | undefined>(AUDITED_KEY, context.getHandler());
    if (!options) return next.handle();

    const req = context.switchToHttp().getRequest();
    return next.handle().pipe(
      tap({
        next: (result) => {
          void this.record(options, req, result);
        },
      }),
    );
  }

  private async record(options: AuditedOptions, req: any, result: any) {
    try {
      const params = req?.params ?? {};
      const body = req?.body ?? {};

      let entityId: string | undefined;
      if (options.entityId?.startsWith('param:')) entityId = params[options.entityId.slice(6)];
      else if (options.entityId?.startsWith('result:')) entityId = result?.[options.entityId.slice(7)];

      const metadata: Record<string, unknown> = {};
      if (options.captureParams) metadata.params = params;
      if (options.bodyKeys) metadata.fields = Object.keys(body);
      for (const key of options.captureBody ?? []) {
        if (body[key] !== undefined) metadata[key] = body[key];
      }

      await this.audit.log({
        schoolId: typeof result?.schoolId === 'string' ? result.schoolId : null,
        userId: req?.user?.id,
        action: options.action,
        entityType: options.entityType,
        entityId: typeof entityId === 'string' ? entityId : undefined,
        metadata: Object.keys(metadata).length ? metadata : undefined,
      });
    } catch {
      // The action already succeeded; a logging failure must not surface to the caller.
    }
  }
}
