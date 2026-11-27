import { Module, forwardRef } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { WebhookController } from './webhook.controller'
import { WebhookService } from './webhook.service'
import { AuthModule } from '../auth/auth.module'
import { UsersModule } from '../users/users.module'
import { MailModule } from '../mail/mail.module'
import { BillingModule } from '../billing/billing.module'
import { WebhookQueueService } from './queue/webhook-queue.service'
import { WebhookQueueProcessor } from './queue/webhook-queue.processor'
import {
  WebhookNotificationEntity,
  WebhookSubscriptionEntity,
} from './webhook.entity'

@Module({
  imports: [
    TypeOrmModule.forFeature([
      WebhookSubscriptionEntity,
      WebhookNotificationEntity,
    ]),
    AuthModule,
    UsersModule,
    MailModule,
    forwardRef(() => BillingModule),
  ],
  controllers: [WebhookController],
  providers: [WebhookService, WebhookQueueService, WebhookQueueProcessor],
  exports: [WebhookService],
})
export class WebhookModule {}
