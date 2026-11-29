import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AuthModule } from '../auth/auth.module'
import { UsersModule } from '../users/users.module'
import {
  PlanEntity,
  SubscriptionEntity,
} from '../billing/billing.entity'
import { UserEntity } from '../database/entities/user.entity'
import { AdminController } from './admin.controller'
import { AdminGuard } from './admin.guard'
import { AdminService } from './admin.service'

@Module({
  imports: [
    TypeOrmModule.forFeature([PlanEntity, SubscriptionEntity, UserEntity]),
    AuthModule,
    UsersModule,
  ],
  controllers: [AdminController],
  providers: [AdminService, AdminGuard],
})
export class AdminModule {}
