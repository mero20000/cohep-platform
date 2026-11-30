import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/**
 * Cloudflare Turnstile verification, shared by every public form that needs a captcha
 * (student registration, new-church sign-up).
 *
 * Verification is enforced whenever TURNSTILE_SECRET_KEY is set: a missing or failing token
 * is refused. With no secret configured (local development) it is skipped.
 */
@Injectable()
export class TurnstileService {
  private readonly logger = new Logger(TurnstileService.name);

  constructor(private readonly config: ConfigService) {}

  /** True when the request may proceed. */
  async verify(token?: string): Promise<boolean> {
    const secret = this.config.get<string>('TURNSTILE_SECRET_KEY');
    if (!secret) return true;
    if (!token) return false;
    try {
      const res = await fetch(SITEVERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret, response: token }),
      });
      const data: any = await res.json();
      return data.success === true;
    } catch (err) {
      this.logger.warn(`Turnstile siteverify failed: ${(err as Error).message}`);
      return false;
    }
  }
}
