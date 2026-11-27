import { HandlebarsAdapter, MailerModule } from '@nest-modules/mailer'
import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { join } from 'path'
import {
  EmailSuppressionEntity,
  EmailTemplateEntity,
  SentEmailEntity,
} from '../database/entities/mail.entity'
import { UserEntity } from '../database/entities/user.entity'
import { mailTransportConfig } from './mail.config'
import { MailService } from './mail.service'
import { EmailTemplatesService } from './email-templates.service'
import { EmailController } from './email.controller'
import { SesEventsService } from './ses-events.service'

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SentEmailEntity,
      EmailTemplateEntity,
      EmailSuppressionEntity,
      UserEntity,
    ]),
    MailerModule.forRoot({
      transport: mailTransportConfig,
      defaults: {
        from: `${process.env.MAIL_FROM}`,
      },
      template: {
        dir: join(__dirname, 'templates'),
        adapter: new HandlebarsAdapter(),
        options: {
          strict: true,
        },
      },
      // Top level, not under `template`: the adapter reads partials from
      // MailerOptions.options, and every template is a block inside the shared
      // email-layout partial.
      options: {
        partials: {
          dir: join(__dirname, 'templates', 'partials'),
          options: { strict: true },
        },
      },
    } as any),
  ],
  controllers: [EmailController],
  providers: [MailService, EmailTemplatesService, SesEventsService],
  exports: [MailService, EmailTemplatesService],
})
export class MailModule {}
