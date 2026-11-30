import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import { PrismaService } from '../../database/prisma.service';
import { MailService } from '../mail/mail.service';
import { LoginThrottleService } from './login-throttle.service';
import { PasswordResetThrottleService } from './password-reset-throttle.service';

jest.mock('bcrypt', () => ({
  hash: jest.fn().mockResolvedValue('hashed-password'),
  compare: jest.fn().mockResolvedValue(true),
}));

describe('AuthService', () => {
  let service: AuthService;
  let prisma: any;
  let jwt: any;
  let config: any;
  let mail: any;
  let resetThrottle: any;

  const IAT_SEC = 1_752_000_000;
  const baseUser = {
    id: 'user-1',
    email: 'user@example.com',
    schoolId: 'school-1',
    isActive: true,
    passwordChangedAt: null,
  };

  const prismaMock = {
    user: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    school: { findFirst: jest.fn(), findMany: jest.fn() },
    refreshToken: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prismaMock },
        {
          provide: JwtService,
          useValue: {
            signAsync: jest.fn().mockResolvedValue('reset-token'),
            verifyAsync: jest.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, def?: any) => {
              if (key === 'JWT_SECRET') return 'test-secret';
              if (key === 'FRONTEND_URL') return 'https://front.example.com';
              return def;
            }),
          },
        },
        {
          provide: MailService,
          useValue: {
            sendPasswordReset: jest.fn().mockResolvedValue(undefined),
            sendRegistrationNotification: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: LoginThrottleService,
          useValue: { assertNotLocked: jest.fn(), recordFailure: jest.fn(), clear: jest.fn() },
        },
        {
          provide: PasswordResetThrottleService,
          useValue: { assertAllowed: jest.fn() },
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    prisma = module.get(PrismaService);
    jwt = module.get(JwtService);
    config = module.get(ConfigService);
    mail = module.get(MailService);
    resetThrottle = module.get(PasswordResetThrottleService);

    jest.clearAllMocks();
    jwt.verifyAsync.mockReset();
    jwt.verifyAsync.mockResolvedValue({
      sub: 'user-1',
      email: 'user@example.com',
      purpose: 'password-reset',
      typ: 'reset',
      iat: IAT_SEC,
    });
  });

  describe('forgotPassword', () => {
    it('prefers a super_admin account when no school is given', async () => {
      prisma.user.findFirst.mockResolvedValue(baseUser);

      const result = await service.forgotPassword(
        { email: 'user@example.com' },
        'https://cohep-platform.vercel.app',
      );

      expect(prisma.user.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ email: 'user@example.com', userRoles: { some: { role: { name: 'super_admin' } } } }),
        }),
      );
      expect(mail.sendPasswordReset).toHaveBeenCalledWith(
        'user@example.com',
        'https://cohep-platform.vercel.app/reset-password?token=reset-token',
      );
      expect(result.message).toContain('If an account exists');
    });

    it('falls back to a generic lookup when no super_admin exists', async () => {
      prisma.user.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(baseUser);

      await service.forgotPassword({ email: 'user@example.com' });

      expect(prisma.user.findFirst).toHaveBeenCalledTimes(2);
      expect(mail.sendPasswordReset).toHaveBeenCalledTimes(1);
    });

    it('resolves via school when schoolIdentifier is provided', async () => {
      prisma.school.findFirst.mockResolvedValue({ id: 'school-1' });
      prisma.user.findFirst.mockResolvedValue(baseUser);

      await service.forgotPassword({ email: 'user@example.com', schoolIdentifier: 'niangelos-main' });

      expect(prisma.user.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ schoolId: 'school-1' }) }),
      );
      expect(mail.sendPasswordReset).toHaveBeenCalledTimes(1);
    });

    it('returns the generic message without sending mail for an unknown email', async () => {
      prisma.user.findFirst.mockResolvedValue(null);

      const result = await service.forgotPassword({ email: 'ghost@example.com' });

      expect(mail.sendPasswordReset).not.toHaveBeenCalled();
      expect(result.message).toContain('If an account exists');
    });

    it('does not send mail for a deactivated account', async () => {
      prisma.user.findFirst.mockResolvedValue({ ...baseUser, isActive: false });

      await service.forgotPassword({ email: 'user@example.com' });

      expect(mail.sendPasswordReset).not.toHaveBeenCalled();
    });

    it('returns the generic message for an unknown school identifier', async () => {
      prisma.school.findFirst.mockResolvedValue(null);

      const result = await service.forgotPassword({ email: 'user@example.com', schoolIdentifier: 'nope' });

      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      expect(mail.sendPasswordReset).not.toHaveBeenCalled();
      expect(result.message).toContain('If an account exists');
    });

    it('uses FRONTEND_URL env as the link base when no origin is present', async () => {
      prisma.user.findFirst.mockResolvedValue(baseUser);

      await service.forgotPassword({ email: 'user@example.com' });

      expect(mail.sendPasswordReset).toHaveBeenCalledWith(
        'user@example.com',
        'https://front.example.com/reset-password?token=reset-token',
      );
    });

    it('propagates rate-limit rejection', async () => {
      resetThrottle.assertAllowed.mockImplementation(() => {
        throw new HttpException('Too many password reset requests. Please try again later.', HttpStatus.TOO_MANY_REQUESTS);
      });

      await expect(service.forgotPassword({ email: 'user@example.com' }, undefined, '1.2.3.4')).rejects.toThrow(HttpException);
    });

    it('swallows mail failures and still returns the generic message', async () => {
      prisma.user.findFirst.mockResolvedValue(baseUser);
      mail.sendPasswordReset.mockRejectedValue(new Error('smtp down'));

      const result = await service.forgotPassword({ email: 'user@example.com' });

      expect(result.message).toContain('If an account exists');
    });
  });

  describe('sendResetLinkForUser', () => {
    it('emails a reset link and returns only a masked address', async () => {
      prisma.user.findFirst.mockResolvedValue({ id: 'u1', email: 'user@example.com', isActive: true });
      const result = await service.sendResetLinkForUser('u1', 'https://front.example.com');
      expect(mail.sendPasswordReset).toHaveBeenCalledWith(
        'user@example.com',
        'https://front.example.com/reset-password?token=reset-token',
      );
      expect(result.email).not.toContain('user@');
    });

    it('rejects unknown and deactivated users', async () => {
      prisma.user.findFirst.mockResolvedValueOnce(null);
      await expect(service.sendResetLinkForUser('nope')).rejects.toThrow('User not found');
      prisma.user.findFirst.mockResolvedValueOnce({ id: 'u1', email: 'a@b.com', isActive: false });
      await expect(service.sendResetLinkForUser('u1')).rejects.toThrow('deactivated');
      expect(mail.sendPasswordReset).not.toHaveBeenCalled();
    });
  });

  describe('verifyResetToken', () => {
    it('returns the masked email for a valid token', async () => {
      prisma.user.findUnique.mockResolvedValue(baseUser);

      const result = await service.verifyResetToken('valid-token');

      expect(result.email).toBe('us••@example.com');
    });

    it('rejects a token whose user no longer exists', async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      await expect(service.verifyResetToken('valid-token')).rejects.toThrow(BadRequestException);
    });

    it('rejects an already-used token', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        passwordChangedAt: new Date((IAT_SEC + 5) * 1000),
      });

      await expect(service.verifyResetToken('valid-token')).rejects.toThrow(BadRequestException);
    });

    it('rejects an invalid signature', async () => {
      jwt.verifyAsync.mockRejectedValue(new Error('jwt expired'));
      prisma.user.findUnique.mockResolvedValue(baseUser);

      await expect(service.verifyResetToken('bad-token')).rejects.toThrow(BadRequestException);
    });

    it('rejects a token with the wrong purpose', async () => {
      jwt.verifyAsync.mockResolvedValue({ sub: 'user-1', purpose: 'access', typ: 'access', iat: IAT_SEC });
      prisma.user.findUnique.mockResolvedValue(baseUser);

      await expect(service.verifyResetToken('access-token')).rejects.toThrow(BadRequestException);
    });
  });

  describe('resetPassword', () => {
    it('sets a new password and passwordChangedAt', async () => {
      prisma.user.findUnique.mockResolvedValue(baseUser);

      const result = await service.resetPassword('valid-token', 'NewPassword123!');

      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-1' },
          data: expect.objectContaining({
            passwordHash: 'hashed-password',
            passwordChangedAt: expect.any(Date),
          }),
        }),
      );
      expect(result.message).toContain('Password reset successfully');
    });

    it('revokes every refresh token of the user', async () => {
      prisma.user.findUnique.mockResolvedValue(baseUser);

      await service.resetPassword('valid-token', 'NewPassword123!');

      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
    });

    it('refuses a token that is not a reset token, even with the right purpose', async () => {
      jwt.verifyAsync.mockResolvedValue({ sub: 'user-1', purpose: 'password-reset', typ: 'access', iat: IAT_SEC });
      prisma.user.findUnique.mockResolvedValue(baseUser);

      await expect(service.resetPassword('wrong-type', 'NewPassword123!')).rejects.toThrow(BadRequestException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('rejects an already-used token', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...baseUser,
        passwordChangedAt: new Date((IAT_SEC + 5) * 1000),
      });

      await expect(service.resetPassword('valid-token', 'NewPassword123!')).rejects.toThrow(BadRequestException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('rejects an invalid token', async () => {
      jwt.verifyAsync.mockRejectedValue(new Error('jwt expired'));
      prisma.user.findUnique.mockResolvedValue(baseUser);

      await expect(service.resetPassword('bad-token', 'NewPassword123!')).rejects.toThrow(BadRequestException);
    });
  });

  describe('changePassword', () => {
    it('sets passwordChangedAt so outstanding reset links are revoked', async () => {
      prisma.user.findUnique.mockResolvedValue(baseUser);

      await service.changePassword('user-1', 'OldPassword1!', 'NewPassword123!');

      expect(prisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user-1' },
          data: expect.objectContaining({ passwordChangedAt: expect.any(Date) }),
        }),
      );
    });

    it('revokes old refresh tokens and hands this device fresh ones', async () => {
      prisma.user.findUnique.mockResolvedValue(baseUser);

      const result = await service.changePassword('user-1', 'OldPassword1!', 'NewPassword123!');

      expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(prisma.refreshToken.create).toHaveBeenCalledTimes(1);
      expect(result).toEqual(expect.objectContaining({ success: true, accessToken: expect.any(String), refreshToken: expect.any(String) }));
    });
  });

  describe('register', () => {
    const dto: any = {
      email: 'admin@church.org', password: 'Password1', firstName: 'Mina', lastName: 'George',
      churchName: 'St Mark', country: 'Egypt', city: 'Cairo', educationLanguage: 'en', mobileNumber: '+201000000000',
    };

    beforeEach(() => {
      prisma.user.findFirst.mockResolvedValue(null);
      prisma.$transaction.mockImplementation(async (cb: any) =>
        cb({
          church: { create: jest.fn().mockResolvedValue({ id: 'church-1' }) },
          school: { create: jest.fn().mockResolvedValue({ id: 'school-new' }) },
          user: { create: jest.fn().mockResolvedValue({ id: 'user-new', schoolId: 'school-new' }) },
        }),
      );
    });

    it('queues a new church for review and signs nobody in', async () => {
      const result: any = await service.register(dto);
      expect(result.pending).toBe(true);
      expect(result.accessToken).toBeUndefined();
      expect(prisma.refreshToken.create).not.toHaveBeenCalled();
    });

    it('never joins an existing school, even if a school identifier is smuggled in', async () => {
      await service.register({ ...dto, schoolIdentifier: 'niangelos-main' });
      expect(prisma.school.findFirst).not.toHaveBeenCalled();
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('searchSchoolsPublic', () => {
    it.each(['', '  ', 'a', 'ab'])('returns nothing and does not query for "%s"', async (q) => {
      expect(await service.searchSchoolsPublic(q)).toEqual([]);
      expect(prisma.school.findMany).not.toHaveBeenCalled();
    });

    it('caps results at five and does not match on slug', async () => {
      prisma.school.findMany.mockResolvedValue([]);
      await service.searchSchoolsPublic('mark');
      const args = prisma.school.findMany.mock.calls[0][0];
      expect(args.take).toBe(5);
      expect(JSON.stringify(args.where)).not.toContain('slug');
    });
  });
});
