import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { Device, DeviceSchema } from '../gateway/schemas/device.schema'
import { SMS, SMSSchema } from '../gateway/schemas/sms.schema'
import {
  Subscription,
  SubscriptionSchema,
} from '../billing/schemas/subscription.schema'
import { User, UserSchema } from './schemas/user.schema'
import { UsersController } from './users.controller'
import { UsersService } from './users.service'
import { UserRollupService } from './user-rollup.service'
import { UserRollupTask } from './tasks/user-rollup.task'
import { TypeOrmModule } from '@nestjs/typeorm'
import { UserEntity } from '../database/entities/user.entity'
import { ApiKeyEntity } from '../database/entities/api-key.entity'
import { DeviceEntity, SmsEntity } from '../database/entities/gateway.entity'

@Module({
  imports: [
    MongooseModule.forFeature([
      {
        name: User.name,
        schema: UserSchema,
      },
      // Read-only here, so the rollup can be derived in one place rather than
      // in each app that needs the numbers. Schema registration only; this
      // module imports neither GatewayModule nor AuthModule.
      { name: Device.name, schema: DeviceSchema },
      { name: SMS.name, schema: SMSSchema },
      { name: Subscription.name, schema: SubscriptionSchema },
    ]),
    TypeOrmModule.forFeature([
      UserEntity,
      ApiKeyEntity,
      DeviceEntity,
      SmsEntity,
    ]),
  ],
  controllers: [UsersController],
  providers: [UsersService, UserRollupService, UserRollupTask],
  exports: [MongooseModule, UsersService, UserRollupService],
})
export class UsersModule {}
