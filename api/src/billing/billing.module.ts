import { Module, forwardRef } from '@nestjs/common'
import { BillingController } from './billing.controller'
import { BillingService } from './billing.service'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from '../auth/auth.module'
import { UsersModule } from '../users/users.module'
import { GatewayModule } from '../gateway/gateway.module'
import { MailModule } from '../mail/mail.module'
import { BillingNotificationsService } from './billing-notifications.service'
import { BillingNotificationsProcessor } from './queue/billing-notifications.processor'
import { CheckoutPromotionService } from './checkout-promotion.service'
import {
  BillingNotificationEntity,
  BillingSettingEntity,
  CheckoutAttemptEntity,
  CheckoutSessionEntity,
  PlanEntity,
  PolarWebhookPayloadEntity,
  SubscriptionEntity,
} from './billing.entity'
import { UserEntity } from '../database/entities/user.entity'

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PlanEntity,
      SubscriptionEntity,
      UserEntity,
      PolarWebhookPayloadEntity,
      CheckoutSessionEntity,
      CheckoutAttemptEntity,
      BillingNotificationEntity,
      BillingSettingEntity,
    ]),
    forwardRef(() => AuthModule),
    forwardRef(() => UsersModule),
    forwardRef(() => GatewayModule),
    MailModule,
  ],
  controllers: [BillingController],
  providers: [
    BillingService,
    BillingNotificationsService,
    BillingNotificationsProcessor,
    CheckoutPromotionService,
  ],
  exports: [BillingService, BillingNotificationsService],
})
export class BillingModule {}
