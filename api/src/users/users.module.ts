import { Module } from '@nestjs/common'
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
    TypeOrmModule.forFeature([
      UserEntity,
      ApiKeyEntity,
      DeviceEntity,
      SmsEntity,
    ]),
  ],
  controllers: [UsersController],
  providers: [UsersService, UserRollupService, UserRollupTask],
  exports: [UsersService, UserRollupService],
})
export class UsersModule {}
