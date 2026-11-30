import { Controller, Post, Get, Patch, Body, UseGuards, Request, HttpCode, HttpStatus, Res, Query, BadRequestException } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateProfileDto, ChangePasswordDto } from '../users/dto/users.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { Public } from '../../common/decorators/public.decorator';
import { TurnstileService } from '../../common/captcha/turnstile.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly turnstile: TurnstileService,
  ) {}

  private readonly cookieOptions: {
    httpOnly: boolean;
    secure: boolean;
    sameSite: 'none' | 'lax' | 'strict' | boolean;
    path: string;
  } = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    path: '/',
  };

  private setAuthCookies(res: Response, tokens: { accessToken: string; refreshToken: string }) {
    res.cookie('token', tokens.accessToken, { ...this.cookieOptions, maxAge: 15 * 60 * 1000 });
    res.cookie('refreshToken', tokens.refreshToken, { ...this.cookieOptions, maxAge: 7 * 24 * 60 * 60 * 1000 });
  }

  private clearAuthCookies(res: Response) {
    res.clearCookie('token', this.cookieOptions);
    res.clearCookie('refreshToken', this.cookieOptions);
  }

  // New-church sign-up only: it creates a pending school that a super admin must approve, and
  // never signs anyone in. Public and abusable, so it has a captcha and a tight per-IP limit.
  @Post('register')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 10 * 60 * 1000 } })
  @ApiOperation({ summary: 'Request registration of a new church (pending super-admin approval)' })
  @ApiResponse({ status: 201, description: 'Registration submitted for review' })
  @ApiResponse({ status: 400, description: 'Captcha verification failed' })
  @ApiResponse({ status: 409, description: 'User already exists' })
  async register(@Body() registerDto: RegisterDto) {
    const { turnstileToken, ...details } = registerDto;
    if (!(await this.turnstile.verify(turnstileToken))) {
      throw new BadRequestException('Captcha verification failed');
    }
    return this.authService.register(details as RegisterDto);
  }

  @Post('login')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Login with email and password' })
  @ApiResponse({ status: 200, description: 'Login successful' })
  @ApiResponse({ status: 401, description: 'Invalid credentials' })
  async login(@Body() loginDto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.login(loginDto);
    this.setAuthCookies(res, result);
    return result;
  }

  @Post('refresh')
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token' })
  @ApiResponse({ status: 200, description: 'Token refreshed successfully' })
  @ApiResponse({ status: 401, description: 'Invalid refresh token' })
  async refresh(@Body() refreshTokenDto: RefreshTokenDto, @Request() req, @Res({ passthrough: true }) res: Response) {
    const refreshToken = refreshTokenDto?.refreshToken || req.cookies?.refreshToken || this.readCookie(req.headers?.cookie, 'refreshToken');
    const result = await this.authService.refreshToken(refreshToken);
    this.setAuthCookies(res, result);
    return result;
  }

  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Logout current user' })
  @ApiResponse({ status: 200, description: 'Logout successful' })
  async logout(@Request() req, @Res({ passthrough: true }) res: Response) {
    const refreshToken = req.cookies?.refreshToken || this.readCookie(req.headers?.cookie, 'refreshToken');
    this.clearAuthCookies(res);
    return this.authService.logoutByRefreshToken(refreshToken);
  }

  private readCookie(cookieHeader: string | undefined, name: string) {
    if (!cookieHeader) return undefined;
    const prefix = `${name}=`;
    return cookieHeader
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(prefix))
      ?.slice(prefix.length);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get current user profile' })
  async getProfile(@Request() req) {
    return this.authService.getProfile(req.user.id);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update current user profile' })
  async updateProfile(@Request() req, @Body() dto: UpdateProfileDto) {
    return this.authService.updateProfile(req.user.id, dto);
  }

  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Change password' })
  async changePassword(@Request() req, @Body() dto: ChangePasswordDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.changePassword(req.user.id, dto.currentPassword, dto.newPassword);
    // Every older session was just ended; this device continues on the fresh tokens.
    this.setAuthCookies(res, result);
    return result;
  }

  @Post('forgot-password')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request a password reset link' })
  @ApiResponse({ status: 200, description: 'Reset link sent if the account exists' })
  async forgotPassword(@Body() dto: ForgotPasswordDto, @Request() req) {
    return this.authService.forgotPassword(dto, req.get('origin') || undefined, req.ip);
  }

  @Get('reset-password/verify')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify a reset token and return the masked email' })
  @ApiResponse({ status: 200, description: 'Masked email for the token owner' })
  @ApiResponse({ status: 400, description: 'Invalid, expired, or used token' })
  async verifyResetToken(@Query('token') token: string) {
    return this.authService.verifyResetToken(token);
  }


  @Post('demo')
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Demo login — instant access with a 2h read-only session' })
  async demoLogin() {
    return this.authService.loginDemo()
  }

  @Get('schools/search')
  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'Public — search schools by name for login autocomplete (3+ characters)' })
  async searchSchools(@Query('q') q: string = '') {
    return this.authService.searchSchoolsPublic(q);
  }

  @Post('reset-password')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Set a new password using a reset token' })
  @ApiResponse({ status: 200, description: 'Password reset' })
  @ApiResponse({ status: 400, description: 'Invalid, expired, or used token' })
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.token, dto.newPassword);
  }
}
