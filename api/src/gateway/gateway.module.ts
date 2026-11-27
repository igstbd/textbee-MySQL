import { forwardRef, Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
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
import { Device, DeviceSchema } from './schemas/device.schema'
import {
  DeviceTombstone,
  DeviceTombstoneSchema,
} from './schemas/device-tombstone.schema'
import { GatewayController } from './gateway.controller'
import { GatewayService } from './gateway.service'
import { AuthModule } from '../auth/auth.module'
import { UsersModule } from '../users/users.module'
import { SMS, SMSSchema } from './schemas/sms.schema'
import { SMSBatch, SMSBatchSchema } from './schemas/sms-batch.schema'
import {
  SMSPartReport,
  SMSPartReportSchema,
} from './schemas/sms-part-report.schema'
import { WebhookModule } from '../webhook/webhook.module'
import { BillingModule } from '../billing/billing.module'
import { ConfigModule } from '@nestjs/config'
import { SmsQueueService } from './queue/sms-queue.service'
import { SmsQueueProcessor } from './queue/sms-queue.processor'
import { SmsStatusUpdateTask } from './tasks/sms-status-update.task'
import { HeartbeatCheckTask } from './tasks/heartbeat-check.task'
import { SmsBatchStatusService } from './sms-batch-status.service'
import { appConfigProviderFactory } from './app-config.provider'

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
    MongooseModule.forFeature([
      {
        name: Device.name,
        schema: DeviceSchema,
      },
      {
        name: DeviceTombstone.name,
        schema: DeviceTombstoneSchema,
      },
      {
        name: SMS.name,
        schema: SMSSchema,
      },
      {
        name: SMSBatch.name,
        schema: SMSBatchSchema,
      },
      {
        name: SMSPartReport.name,
        schema: SMSPartReportSchema,
      },
    ]),
    AuthModule,
    UsersModule,
    forwardRef(() => WebhookModule),
    forwardRef(() => BillingModule),
    ConfigModule,
  ],
  controllers: [GatewayController],
  providers: [
    GatewayService,
    SmsQueueService,
    SmsQueueProcessor,
    SmsStatusUpdateTask,
    HeartbeatCheckTask,
    SmsBatchStatusService,
    appConfigProviderFactory,
  ],
  exports: [MongooseModule, GatewayService, SmsQueueService],
})
export class GatewayModule {}
