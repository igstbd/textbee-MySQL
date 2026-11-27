import { Module } from '@nestjs/common'
import { JwtModule } from '@nestjs/jwt'
import { PassportModule } from '@nestjs/passport'
import { TypeOrmModule } from '@nestjs/typeorm'
import { UsersModule } from '../users/users.module'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'
import { JwtStrategy } from './jwt.strategy'
import { MailModule } from '../mail/mail.module'
import { CommonModule } from '../common/common.module'
import { AccessFootprintService } from './access-footprint.service'
import { AuthGuard } from './guards/auth.guard'
import { OptionalAuthGuard } from './guards/optional-auth.guard'
import { VerificationReminderTask } from './tasks/verification-reminder.task'
import { EmailCorrectionService } from './email-correction.service'
import { ApiKeyEntity } from '../database/entities/api-key.entity'
import { ApiKeyTombstoneEntity } from '../database/entities/api-key-tombstone.entity'
import { PasswordResetEntity } from '../database/entities/password-reset.entity'
import { EmailVerificationEntity } from '../database/entities/email-verification.entity'
import { EmailHistoryEntity } from '../database/entities/email-history.entity'
import { AccessFootprintEntity } from '../database/entities/access-footprint.entity'
import { UserEntity } from '../database/entities/user.entity'
import { DeviceEntity } from '../database/entities/gateway.entity'
import {
  EmailSuppressionEntity,
  SentEmailEntity,
} from '../database/entities/mail.entity'

@Module({
  imports: [
    TypeOrmModule.forFeature([
      UserEntity,
      ApiKeyEntity,
      ApiKeyTombstoneEntity,
      PasswordResetEntity,
      EmailVerificationEntity,
      EmailHistoryEntity,
      AccessFootprintEntity,
      DeviceEntity,
      SentEmailEntity,
      EmailSuppressionEntity,
    ]),
    UsersModule,
    PassportModule,
    JwtModule.register({
      secret: process.env.JWT_SECRET,
      signOptions: {
        expiresIn: process.env.JWT_EXPIRATION || ('60d' as any),
      },
    }),
    MailModule,
    CommonModule,
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    AccessFootprintService,
    JwtStrategy,
    AuthGuard,
    OptionalAuthGuard,
    VerificationReminderTask,
    EmailCorrectionService,
  ],
  exports: [AuthService, JwtModule, AuthGuard, OptionalAuthGuard],
})
export class AuthModule {}
