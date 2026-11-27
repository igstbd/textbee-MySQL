import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { SupportMessageEntity } from '../database/entities/support.entity'
import { UserEntity } from '../database/entities/user.entity'
import { SupportService } from './support.service'
import { SupportController } from './support.controller'
import { UsersModule } from '../users/users.module'
import { BillingModule } from '../billing/billing.module'
import { MailModule } from '../mail/mail.module'
import { AuthModule } from '../auth/auth.module'
import { CommonModule } from '../common/common.module'
@Module({
  imports: [
    TypeOrmModule.forFeature([SupportMessageEntity, UserEntity]),
    UsersModule,
    BillingModule,
    MailModule,
    AuthModule,
    CommonModule,
  ],
  controllers: [SupportController],
  providers: [SupportService],
})
export class SupportModule {}
