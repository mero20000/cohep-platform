import { Module, forwardRef } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { ServantAttendanceService } from './servant-attendance.service';
import { ServantAttendanceInsightsService } from './servant-attendance-insights.service';
import { AuditModule } from '../audit/audit.module';
import { GamificationModule } from '../gamification/gamification.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { AssessmentsModule } from '../assessments/assessments.module';

@Module({
  imports: [AuditModule, forwardRef(() => GamificationModule), NotificationsModule, AnalyticsModule, AssessmentsModule],
  controllers: [AttendanceController],
  providers: [AttendanceService, ServantAttendanceService, ServantAttendanceInsightsService],
  exports: [AttendanceService],
})
export class AttendanceModule {}
