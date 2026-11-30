import { Controller, Get, Post, Patch, Delete, Param, Body, UseGuards, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AdminService, UpdateRegistrationInput } from './admin.service';
import { AuthService } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Admin')
@ApiBearerAuth()
@Roles('super_admin')
@UseGuards(RolesGuard)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly authService: AuthService,
    private readonly auditService: AuditService,
  ) {}

  @Get('registrations')
  async listRegistrations(@Query('status') status?: string) {
    return this.adminService.listAllRegistrations(status);
  }

  @Get('pending-registrations')
  async getPendingRegistrations() {
    return this.adminService.listAllRegistrations('pending');
  }

  @Patch('registrations/:id')
  async updateRegistration(@Param('id') id: string, @Body() body: UpdateRegistrationInput, @CurrentUser('id') actorId: string) {
    return this.adminService.updateRegistration(id, body, actorId);
  }

  @Post('registrations/:id/approve')
  async approveRegistration(@Param('id') id: string, @CurrentUser('id') actorId: string) {
    return this.adminService.approveRegistration(id, actorId);
  }

  @Post('registrations/:id/reject')
  async rejectRegistration(@Param('id') id: string, @CurrentUser('id') actorId: string) {
    return this.adminService.rejectRegistration(id, actorId);
  }

  // Back-compat aliases — the QA harness (docs/superpowers/tests/harness/admin.test.mjs AD-2)
  // and any external callers still hit the old pending-registrations paths.
  @Post('pending-registrations/:id/approve')
  async approveRegistrationLegacy(@Param('id') id: string, @CurrentUser('id') actorId: string) {
    return this.adminService.approveRegistration(id, actorId);
  }

  @Post('pending-registrations/:id/reject')
  async rejectRegistrationLegacy(@Param('id') id: string, @CurrentUser('id') actorId: string) {
    return this.adminService.rejectRegistration(id, actorId);
  }

  @Delete('registrations/:id')
  async deleteRegistration(@Param('id') id: string, @CurrentUser('id') actorId: string) {
    return this.adminService.softDeleteRegistration(id, actorId);
  }

  /**
   * Emails the account holder a standard one-hour reset link. The operator never
   * sees or chooses the password, and the action is audited.
   */
  @Post('users/:userId/send-password-reset')
  async sendPasswordReset(@Param('userId') userId: string, @CurrentUser() actor: any, @Req() req: any) {
    const origin = req?.headers?.origin as string | undefined;
    const result = await this.authService.sendResetLinkForUser(userId, origin);
    await this.adminService.record(actor?.id, 'user.password_reset_requested', undefined, {
      entityType: 'user', entityId: userId, metadata: { sentTo: result.email },
    });
    return { message: `Password reset link sent to ${result.email}` };
  }

  @Get('audit-logs')
  async listAuditLogs(
    @Query('action') action?: string,
    @Query('entityType') entityType?: string,
    @Query('userId') userId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.auditService.list({
      action, entityType, userId,
      page: page ? parseInt(page, 10) || 1 : undefined,
      limit: limit ? parseInt(limit, 10) || 50 : undefined,
    });
  }
}
