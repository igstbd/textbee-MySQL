import { forwardRef, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import {
  AppConfigEntity,
  DeviceEntity,
  DeviceTombstoneEntity,
  SmsBatchEntity,
  SmsEntity,
  SmsPartReportEntity,
} from '../database/entities/gateway.entity'
import { UserEntity } from '../database/entities/user.entity'
import { GatewayController } from './gateway.controller'
import { GatewayService } from './gateway.service'
import { AuthModule } from '../auth/auth.module'
import { UsersModule } from '../users/users.module'
import { WebhookModule } from '../webhook/webhook.module'
import { BillingModule } from '../billing/billing.module'
import { ConfigModule } from '@nestjs/config'
import { SmsQueueService } from './queue/sms-queue.service'
import { SmsQueueProcessor } from './queue/sms-queue.processor'
import { SmsStatusUpdateTask } from './tasks/sms-status-update.task'
import { HeartbeatCheckTask } from './tasks/heartbeat-check.task'
import { SmsBatchStatusService } from './sms-batch-status.service'
import { PartReportCleanupTask } from './tasks/part-report-cleanup.task'
import { appConfigProviderFactory } from './app-config.provider'
import { gatewayModelProviders } from './mysql-model'

@Module({
  imports: [
    TypeOrmModule.forFeature([
      DeviceEntity,
      DeviceTombstoneEntity,
      SmsEntity,
      SmsBatchEntity,
      SmsPartReportEntity,
      AppConfigEntity,
      UserEntity,
    ]),
    AuthModule,
    UsersModule,
    forwardRef(() => WebhookModule),
    forwardRef(() => BillingModule),
    ConfigModule,
  ],
  controllers: [GatewayController],
  providers: [
    ...gatewayModelProviders(),
    GatewayService,
    SmsQueueService,
    SmsQueueProcessor,
    SmsStatusUpdateTask,
    HeartbeatCheckTask,
    SmsBatchStatusService,
    PartReportCleanupTask,
    appConfigProviderFactory,
  ],
  exports: [GatewayService, SmsQueueService],
})
export class GatewayModule {}
