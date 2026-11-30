import { TurnstileService } from './turnstile.service';

describe('TurnstileService', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  const make = (secret?: string) =>
    new TurnstileService({ get: jest.fn().mockReturnValue(secret) } as any);

  it('lets requests through when no secret is configured', async () => {
    expect(await make(undefined).verify(undefined)).toBe(true);
  });

  it('refuses a missing token once a secret is configured', async () => {
    expect(await make('s3cret').verify(undefined)).toBe(false);
  });

  it('accepts a token Cloudflare confirms', async () => {
    global.fetch = jest.fn().mockResolvedValue({ json: async () => ({ success: true }) }) as any;
    expect(await make('s3cret').verify('tok')).toBe(true);
  });

  it('refuses a token Cloudflare rejects', async () => {
    global.fetch = jest.fn().mockResolvedValue({ json: async () => ({ success: false }) }) as any;
    expect(await make('s3cret').verify('tok')).toBe(false);
  });

  it('fails closed when Cloudflare is unreachable', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('network')) as any;
    expect(await make('s3cret').verify('tok')).toBe(false);
  });
});
