import { Injectable, Logger } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { UserEntity } from '../../database/entities/user.entity'
import { SentEmailEntity } from '../../database/entities/mail.entity'
import { MailService } from '../../mail/mail.service'
import { AuthService } from '../auth.service'
import { MonitoredJob, pingJob } from '../../common/job-monitor'
import {
  MySqlAdvisoryLock,
  MysqlAdvisoryLockService,
} from '../../database/mysql-advisory-lock.service'

const HOUR_MS = 60 * 60 * 1000
const BATCH = 500
const MAX_FAILED = 3

// Sends one reminder with a fresh link to password accounts still unverified a day after signup.
@Injectable()
export class VerificationReminderTask {
  private readonly logger = new Logger(VerificationReminderTask.name)

  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    @InjectRepository(SentEmailEntity)
    private readonly sentEmailRepository: Repository<SentEmailEntity>,
    private readonly authService: AuthService,
    private readonly mailService: MailService,
    private readonly locks: MysqlAdvisoryLockService,
  ) {}

  // One run at a time across processes.
  @Cron(CronExpression.EVERY_HOUR)
  async run() {
    let lock: MySqlAdvisoryLock | null
    try {
      lock = await this.locks.tryAcquire('textbee:verification-reminder')
    } catch (e) {
      this.logger.error(
        `Verification reminder MySQL lock failed: ${e?.message ?? e}`,
      )
      return
    }
    if (!lock) {
      this.logger.log('Verification reminder run skipped: lock not acquired')
      return
    }

    try {
      const sent = await this.sendDue(new Date())
      if (sent) this.logger.log(`Sent ${sent} verification reminders`)
      pingJob(MonitoredJob.verificationReminder)
    } catch (e) {
      this.logger.error(`Verification reminder run failed: ${e?.message ?? e}`)
    } finally {
      try {
        await lock.release()
      } catch (error) {
        this.logger.error(
          `Verification reminder MySQL lock release failed: ${error?.message ?? error}`,
        )
      }
    }
  }

  async sendDue(now: Date): Promise<number> {
    const start = new Date(now.getTime() - 48 * HOUR_MS)
    const end = new Date(now.getTime() - 24 * HOUR_MS)
    let last: { createdAt: Date; id: string } | null = null
    let sent = 0

    // Pages by _id, which carries the creation time, so every account in the window is reached.
    for (;;) {
      const query = this.userRepository
        .createQueryBuilder('user')
        .select(['user._id', 'user.email', 'user.createdAt'])
        .where('user.createdAt >= :start AND user.createdAt < :end', {
          start,
          end,
        })
        .andWhere('user.googleId IS NULL')
        .andWhere('user.emailVerifiedAt IS NULL')
        .andWhere('user.emailVerificationWaivedAt IS NULL')
        .andWhere('user.accountDeletionRequestedAt IS NULL')
        .andWhere('user.isBanned = :banned', { banned: false })
        .orderBy('user.createdAt', 'ASC')
        .addOrderBy('user._id', 'ASC')
        .take(BATCH)
      if (last) {
        query.andWhere(
          '(user.createdAt > :lastCreated OR (user.createdAt = :lastCreated AND user._id > :lastId))',
          { lastCreated: last.createdAt, lastId: last.id },
        )
      }
      const users = await query.getMany()
      if (!users.length) return sent

      const done = await this.doneUserIds(users.map((u) => u._id))
      for (const user of users) {
        if (done.has(String(user._id))) continue
        const verificationUrl =
          await this.authService.mintEmailVerificationLink(user, user.email, {
            lifetimeMs: 24 * HOUR_MS,
            source: 'reminder',
          })
        const result = await this.mailService.sendTemplated({
          key: 'V2',
          userId: user._id,
          to: user.email,
          vars: { verificationUrl, linkTtl: '24 hours' },
          redactVars: ['verificationUrl'],
        })
        if (result === 'sent') sent++
      }
      if (users.length < BATCH) return sent
      last = {
        createdAt: users[users.length - 1].createdAt,
        id: users[users.length - 1]._id,
      }
    }
  }

  // Sent or skipped once, or failed MAX_FAILED times.
  private async doneUserIds(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set()
    const rows = await this.sentEmailRepository
      .createQueryBuilder('email')
      .select('email.user', 'user')
      .addSelect(
        "SUM(CASE WHEN email.status IN ('sent', 'skipped') THEN 1 ELSE 0 END)",
        'done',
      )
      .addSelect(
        "SUM(CASE WHEN email.status = 'failed' THEN 1 ELSE 0 END)",
        'failed',
      )
      .where('email.type = :type', { type: 'V2' })
      .andWhere('email.user IN (:...ids)', { ids })
      .groupBy('email.user')
      .getRawMany()
    return new Set(
      rows
        .filter((r) => r.done > 0 || r.failed >= MAX_FAILED)
        .map((r) => String(r.user)),
    )
  }
}
