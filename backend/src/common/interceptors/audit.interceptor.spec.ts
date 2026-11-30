import { of, throwError, lastValueFrom } from 'rxjs';
import { Reflector } from '@nestjs/core';
import { AuditInterceptor } from './audit.interceptor';

describe('AuditInterceptor', () => {
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const reflector = { get: jest.fn() } as unknown as Reflector;
  const interceptor = new AuditInterceptor(reflector, audit as any);
  const flush = () => new Promise((r) => setImmediate(r));

  const ctx = (req: any) => ({
    getHandler: () => () => undefined,
    switchToHttp: () => ({ getRequest: () => req }),
  }) as any;

  beforeEach(() => jest.clearAllMocks());

  it('does nothing for handlers that are not marked @Audited', async () => {
    (reflector.get as jest.Mock).mockReturnValue(undefined);
    await lastValueFrom(interceptor.intercept(ctx({}), { handle: () => of('ok') }));
    await flush();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('logs actor, entity from the route param, and only allow-listed body fields', async () => {
    (reflector.get as jest.Mock).mockReturnValue({
      action: 'role.permissions_update', entityType: 'role', entityId: 'param:role', captureBody: ['permissions'],
    });
    const req = { user: { id: 'sa1' }, params: { role: 'servant' }, body: { permissions: ['a:b'], password: 'secret' } };
    await lastValueFrom(interceptor.intercept(ctx(req), { handle: () => of({ ok: true }) }));
    await flush();
    expect(audit.log).toHaveBeenCalledWith({
      schoolId: null, userId: 'sa1', action: 'role.permissions_update', entityType: 'role',
      entityId: 'servant', metadata: { permissions: ['a:b'] },
    });
  });

  it('takes the entity id from the result and records field names only for bodyKeys', async () => {
    (reflector.get as jest.Mock).mockReturnValue({ action: 'user.create', entityType: 'user', entityId: 'result:id', bodyKeys: true });
    const req = { user: { id: 'sa1' }, params: {}, body: { email: 'x@y.z', password: 'secret' } };
    await lastValueFrom(interceptor.intercept(ctx(req), { handle: () => of({ id: 'u9', schoolId: 's1' }) }));
    await flush();
    const arg = audit.log.mock.calls[0][0];
    expect(arg).toMatchObject({ entityId: 'u9', schoolId: 's1', metadata: { fields: ['email', 'password'] } });
    expect(JSON.stringify(arg)).not.toContain('secret');
  });

  it('writes nothing when the handler fails, and never throws when logging fails', async () => {
    (reflector.get as jest.Mock).mockReturnValue({ action: 'x', entityType: 'y' });
    await expect(
      lastValueFrom(interceptor.intercept(ctx({ params: {}, body: {} }), { handle: () => throwError(() => new Error('boom')) })),
    ).rejects.toThrow('boom');
    expect(audit.log).not.toHaveBeenCalled();

    audit.log.mockRejectedValueOnce(new Error('db down'));
    await expect(lastValueFrom(interceptor.intercept(ctx({ params: {}, body: {} }), { handle: () => of(1) }))).resolves.toBe(1);
    await flush();
  });
});
