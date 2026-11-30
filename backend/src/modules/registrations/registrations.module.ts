import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { RegistrationsService } from './registrations.service';
import { RegistrationsController } from './registrations.controller';
import { TurnstileService } from '../../common/captcha/turnstile.service';

@Module({
  imports: [NotificationsModule],
  controllers: [RegistrationsController],
  providers: [RegistrationsService, TurnstileService],
  exports: [RegistrationsService],
})
export class RegistrationsModule {}
