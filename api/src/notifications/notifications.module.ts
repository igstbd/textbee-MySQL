import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from '../auth/auth.module'
import { BillingModule } from '../billing/billing.module'
import {
  DashboardNotificationEntity,
  NotificationSettingsEntity,
  NotificationStateEntity,
} from '../database/entities/notification.entity'
import { UserEntity } from '../database/entities/user.entity'
import { UsersModule } from '../users/users.module'
import { NotificationContextLoader } from './context-loader'
import { NotificationsController } from './notifications.controller'
import { NotificationsService } from './notifications.service'

@Module({
  imports: [
    TypeOrmModule.forFeature([
      DashboardNotificationEntity,
      NotificationStateEntity,
      NotificationSettingsEntity,
      UserEntity,
    ]),
    UsersModule,
    AuthModule,
    BillingModule,
  ],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationContextLoader],
  exports: [NotificationsService],
})
export class NotificationsModule {}
