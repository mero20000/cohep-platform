import {
  Controller, Get, Post, Put, Delete, Body, Param, Query, Req,
} from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Roles, STAFF_ROLES } from '../../common/decorators/roles.decorator';
import { AttendanceService } from './attendance.service';
import { CreateAttendanceSessionDto } from './dto/create-attendance-session.dto';
import { UpdateAttendanceSessionDto } from './dto/update-attendance-session.dto';
import { MarkAttendanceDto, FinalizeAttendanceDto } from './dto/mark-attendance.dto';
import { QrCheckInDto } from './dto/qr-checkin.dto';
import { CreateServantFollowUpDto } from './dto/servant-follow-up.dto';
import { ServantAttendanceInsightsService } from './servant-attendance-insights.service';

@ApiTags('attendance')
@Roles(...STAFF_ROLES)
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendanceService: AttendanceService,
    private readonly servantInsights: ServantAttendanceInsightsService,
  ) {}

  // Servant attendance insights. The two static routes come first, ahead of the
  // `servants/:id/...` ones, so a servant id can never shadow them.

  @Get('servants/summary')
  @ApiOperation({ summary: 'Every in-scope servant with attendance rate, missed streak and needs-check-in flag' })
  async getServantSummary(
    @Req() req: any,
    @Query('groupId') groupId?: string,
    @Query('levelId') levelId?: string,
  ) {
    return this.servantInsights.getSummary(req.user, { groupId, levelId });
  }

  @Get('servants/roster-search')
  @ApiOperation({ summary: 'Search servants and priests school-wide by name (for adding a substitute)' })
  async searchServantRoster(@Req() req: any, @Query('q') q?: string | string[]) {
    // A repeated ?q=a&q=b arrives as an array, ?q[x]=y as an object: take the first string, never throw.
    const first = Array.isArray(q) ? q[0] : q;
    const query = typeof first === 'string' ? first.trim().slice(0, 100) : '';
    return this.servantInsights.searchRoster(req.user, query);
  }

  @Get('servants/:id/history')
  @ApiOperation({ summary: 'A servant\'s recorded sessions, stats and follow-up log' })
  async getServantHistory(@Param('id') id: string, @Req() req: any) {
    return this.servantInsights.getHistory(req.user, id);
  }

  @Post('servants/:id/follow-ups')
  @ApiOperation({ summary: 'Log that a servant was contacted after missing classes' })
  async addServantFollowUp(
    @Param('id') id: string,
    @Body() dto: CreateServantFollowUpDto,
    @Req() req: any,
  ) {
    return this.servantInsights.addFollowUp(req.user, id, dto.note);
  }

  @Get('sessions')
  @ApiOperation({ summary: 'Get attendance sessions' })
  async getSessions(
    @Req() req: any,
    @Query('schoolId') schoolId: string = '',
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('levelId') levelId?: string,
    @Query('groupId') groupId?: string,
    @Query('servantId') servantId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('notes') notes?: string,
    @Query('excludeNotes') excludeNotes?: string,
    @Query('type') type?: string,
  ) {
    return this.attendanceService.getSessions(schoolId, {
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : 50,
      status, levelId, groupId, servantId, from, to, notes, excludeNotes, type,
    }, req.user);
  }

  @Get('stats')
  @ApiOperation({ summary: 'Get attendance session stats' })
  async getStats(
    @Query('schoolId') schoolId: string = '',
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.attendanceService.getSessionStats(schoolId, { from, to });
  }

  @Get('enrolled-count')
  @ApiOperation({ summary: 'Get the active enrolled student headcount — the denominator for insights' })
  async getEnrolledCount(@Query('schoolId') schoolId: string = '') {
    return { enrolledStudents: await this.attendanceService.getEnrolledStudentCount(schoolId) };
  }

  @Get('top-absentees')
  @ApiOperation({ summary: 'Students with the most absences in a date range (insights drill-down)' })
  async getTopAbsentees(
    @Query('schoolId') schoolId: string = '',
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    return this.attendanceService.getTopAbsentees(schoolId, { from, to, limit: limit ? parseInt(limit, 10) : undefined });
  }

  @Get('student-search')
  @ApiOperation({ summary: 'Search students and get attendance records' })
  async searchStudentAttendance(
    @Query('q') q?: string,
    @Query('schoolId') schoolId: string = '',
  ) {
    return this.attendanceService.searchStudentAttendance(q || '', schoolId);
  }

  @Get('level-stats')
  @ApiOperation({ summary: 'Get attendance stats by level' })
  async getLevelStats(
    @Query('schoolId') schoolId: string = '',
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.attendanceService.getLevelStats(schoolId, { from, to });
  }

  @Get('group-stats')
  @ApiOperation({ summary: 'Get attendance stats by group' })
  async getGroupStats(
    @Query('schoolId') schoolId: string = '',
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.attendanceService.getGroupStats(schoolId, { from, to });
  }

  @Get('missed')
  @ApiOperation({ summary: 'Classes the current servant can still record (unfinished past sessions and usual teaching days with none)' })
  async missed(@Req() req: any) {
    return this.attendanceService.getMissedSessions(req.user);
  }

  @Get('sessions/:id')
  @ApiOperation({ summary: 'Get an attendance session by ID' })
  async getSessionById(@Param('id') id: string) {
    return this.attendanceService.getSessionById(id);
  }

  @Get('diagnostics/auto-seed-suspects')
  @Roles('super_admin', 'admin', 'principal')
  @ApiOperation({ summary: 'List sessions whose records look auto-seeded (diagnostic, no writes)' })
  async findAutoSeedSuspects(
    @Query('schoolId') schoolId: string = '',
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    return this.attendanceService.findSuspectAutoSeeds(schoolId, {
      from,
      to,
      limit: limit ? parseInt(limit, 10) : undefined,
    });
  }

  @Post('diagnostics/auto-seed-reset')
  @Roles('super_admin', 'admin', 'principal')
  @ApiOperation({ summary: 'Reset auto-seed-like records to unmarked (dry run unless confirmed)' })
  async resetAutoSeedSuspects(
    @Body() body: { schoolId?: string; from?: string; to?: string; limit?: number; dryRun?: boolean; confirm?: boolean },
    @Req() req: any,
  ) {
    // This route writes. A non-super-admin always acts on their own school, whatever the body says.
    const isSuperAdmin = req.user?.roles?.includes('super_admin');
    const schoolId = isSuperAdmin ? body.schoolId || '' : req.user?.schoolId || '';
    return this.attendanceService.resetSuspectAutoSeeds(schoolId, {
      from: body.from,
      to: body.to,
      limit: body.limit,
      dryRun: body.dryRun,
      confirm: body.confirm,
    });
  }

  @Post('sessions')
  @ApiOperation({ summary: 'Create an attendance session' })
  async createSession(@Body() dto: CreateAttendanceSessionDto, @Req() req: any) {
    return this.attendanceService.createSession(dto, req.user);
  }

  @Post('sessions/:id/mark')
  @ApiOperation({ summary: 'Mark attendance for a session' })
  async markAttendance(
    @Param('id') id: string,
    @Body() dto: MarkAttendanceDto,
    @Req() req: any,
  ) {
    return this.attendanceService.markAttendance(id, dto, req.user);
  }

  @Post('sessions/:id/finalize')
  @ApiOperation({ summary: 'Save marks and complete the session in a single transaction' })
  async finalizeSession(
    @Param('id') id: string,
    @Body() dto: FinalizeAttendanceDto,
    @Req() req: any,
  ) {
    return this.attendanceService.finalizeSession(id, dto, req.user);
  }

  @Put('sessions/:id')
  @ApiOperation({ summary: 'Update an attendance session' })
  async updateSession(
    @Param('id') id: string,
    @Body() dto: UpdateAttendanceSessionDto,
    @Req() req: any,
  ) {
    return this.attendanceService.updateSession(id, dto, req.user);
  }

  @Post('sessions/:id/subject-item/pass')
  @ApiOperation({ summary: 'Servant marks a student as PASSED for this session\'s subject item (reflects to parent portal, optional WhatsApp)' })
  async markSubjectPassed(
    @Param('id') id: string,
    @Body() body: { studentId: string },
    @Req() req: any,
  ) {
    return this.attendanceService.markSubjectPassed(id, body.studentId, req.user?.id);
  }

  @Post('sessions/:id/subject-item')
  @ApiOperation({ summary: 'Mark the delivered subject item in_progress/completed (creates a draft assessment + reports sessions used on completion)' })
  async markSubjectItem(
    @Param('id') id: string,
    @Body() body: { status: 'in_progress' | 'completed'; subjectItemId?: string },
  ) {
    return this.attendanceService.markSubjectItemStatus(id, body.status, body.subjectItemId);
  }

  @Delete('sessions/:id')
  @Roles('super_admin')
  @ApiOperation({ summary: 'Delete an attendance session (soft)' })
  async deleteSession(@Param('id') id: string) {
    return this.attendanceService.deleteSession(id);
  }

  @Post('sessions/batch-delete')
  @Roles('super_admin')
  @ApiOperation({ summary: 'Batch delete multiple attendance sessions (only scheduled status allowed)' })
  async batchDeleteSessions(@Body() body: { sessionIds: string[] }) {
    return this.attendanceService.batchDeleteSessions(body.sessionIds);
  }

  @Post('sessions/generate')
  @ApiOperation({ summary: 'Generate attendance sessions from active days (all or specific)' })
  async generateSessions(
    @Query('schoolId') schoolId: string = '',
    @Query('groupId') groupId?: string,
    @Query('levelId') levelId?: string,
    @Query('gradeId') gradeId?: string,
  ) {
    return this.attendanceService.generateSessions(schoolId, { groupId, levelId, gradeId });
  }

  @Post('sessions/recurring')
  @ApiOperation({ summary: 'Create recurring weekly sessions' })
  async createRecurringSessions(
    @Req() req: any,
    @Body() body: { groupId: string; levelId: string; dayOfWeek: number; time: string; weeks?: number },
    @Query('schoolId') schoolId: string = '',
  ) {
    return this.attendanceService.createRecurringSessions(req.user.id, schoolId, body);
  }

  @Put('sessions/:id/records/batch')
  @ApiOperation({ summary: 'Batch update attendance records' })
  async batchUpdateRecords(
    @Param('id') id: string,
    @Body() body: { updates: Array<{ studentId: string; status: string }> },
    @Req() req: any,
  ) {
    return this.attendanceService.batchUpdateRecords(id, body.updates, req.user);
  }

  @Put('sessions/:id/notes')
  @ApiOperation({ summary: 'Update session notes' })
  async updateSessionNotes(
    @Param('id') id: string,
    @Body() body: { notes: string },
  ) {
    return this.attendanceService.updateSessionNotes(id, body.notes);
  }

  @Post('qr-checkin')
  @ApiOperation({ summary: 'QR check-in — mark a student present by scanning their QR code' })
  async qrCheckIn(@Req() req: any, @Body() dto: QrCheckInDto) {
    return this.attendanceService.qrCheckIn(req.user.id, dto.studentId);
  }

  @Post('start-class')
  @ApiOperation({ summary: 'Start class for today (or a past day via date=YYYY-MM-DD) — auto-detect group, or use specified groupId/levelId/gradeId/gender' })
  async startClass(@Req() req: any, @Query('groupId') groupId?: string, @Query('levelId') levelId?: string, @Query('gradeId') gradeId?: string, @Query('gender') gender?: string, @Query('date') date?: string) {
    return this.attendanceService.startClass(req.user.id, groupId, levelId, gradeId, gender, date);
  }

  @Post('sessions/:id/start')
  @ApiOperation({ summary: 'Start a scheduled attendance session manually' })
  async startSession(@Param('id') id: string, @Req() req: any) {
    return this.attendanceService.startSession(id, req.user.id, req.user.roles);
  }

  @Get('liturgy-heatmap')
  @ApiOperation({ summary: 'Get liturgy vs class attendance heatmap data' })
  async liturgyHeatmap(
    @Query('schoolId') schoolId: string = '',
    @Query('groupId') groupId?: string,
  ) {
    return this.attendanceService.liturgyHeatmap(schoolId, groupId);
  }
}
