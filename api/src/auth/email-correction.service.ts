import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import * as bcrypt from 'bcryptjs'
import { randomBytes } from 'node:crypto'
import { DataSource, Repository } from 'typeorm'
import { UserEntity } from '../database/entities/user.entity'
import { EmailVerificationEntity } from '../database/entities/email-verification.entity'
import { PasswordResetEntity } from '../database/entities/password-reset.entity'
import { EmailHistoryEntity } from '../database/entities/email-history.entity'
import { EmailSuppressionEntity } from '../database/entities/mail.entity'
import { UserRole } from '../users/user-roles.enum'
import { AuthService } from './auth.service'

export type CorrectEmailIneligibleReason =
  'verified' | 'has_activity' | 'not_available'

export type CorrectEmailEligibility =
  { eligible: true } | { eligible: false; reason: CorrectEmailIneligibleReason }
type IdLike = string | { toString(): string }

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_ATTEMPTS_PER_DAY = 10
const MAX_CHANGES_PER_DAY = 3
// Counts one attempt and starts the 24 hour window on the first one.
const fail = (error: string, status: HttpStatus) =>
  new HttpException({ error }, status)

const ALREADY_VERIFIED = () =>
  fail(
    'Your email is already verified. Contact support to change it.',
    HttpStatus.FORBIDDEN,
  )
const CONTACT_SUPPORT = () =>
  fail('Contact support to change your email.', HttpStatus.FORBIDDEN)
const TOO_MANY = () =>
  fail(
    'Too many email changes. Try again tomorrow or contact support.',
    HttpStatus.TOO_MANY_REQUESTS,
  )
const IN_USE = () =>
  fail(
    'This email is already in use. Sign in with it instead.',
    HttpStatus.CONFLICT,
  )

// Lets an unverified account with no activity fix a mistyped email.
@Injectable()
export class EmailCorrectionService {
  private readonly logger = new Logger(EmailCorrectionService.name)

  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    @InjectRepository(EmailHistoryEntity)
    private readonly emailHistoryRepository: Repository<EmailHistoryEntity>,
    @InjectRepository(EmailSuppressionEntity)
    private readonly suppressionRepository: Repository<EmailSuppressionEntity>,
    @InjectRepository(EmailVerificationEntity)
    private readonly emailVerificationRepository: Repository<EmailVerificationEntity>,
    @InjectRepository(PasswordResetEntity)
    private readonly passwordResetRepository: Repository<PasswordResetEntity>,
    private readonly authService: AuthService,
    private readonly dataSource: DataSource,
  ) {}

  async eligibility(request: {
    apiKey?: unknown
    user: { _id: IdLike }
  }): Promise<CorrectEmailEligibility> {
    if (request.apiKey) return { eligible: false, reason: 'not_available' }
    const user = await this.loadUser(request.user._id)
    const reason = await this.ineligibleReason(user)
    return reason ? { eligible: false, reason } : { eligible: true }
  }

  async correctEmail(
    request: { apiKey?: unknown; user: { _id: IdLike } },
    body: { newEmail?: unknown; currentPassword?: unknown },
  ): Promise<{ message: string; email: string; sent: boolean }> {
    if (request.apiKey) {
      throw fail(
        'Use the dashboard to change your email.',
        HttpStatus.FORBIDDEN,
      )
    }

    const { newEmail: rawEmail, currentPassword } = body ?? {}
    if (typeof rawEmail !== 'string') {
      throw fail('Invalid email', HttpStatus.BAD_REQUEST)
    }
    if (typeof currentPassword !== 'string') {
      throw fail('Your password is incorrect.', HttpStatus.BAD_REQUEST)
    }
    const newEmail = rawEmail.trim().toLowerCase()
    await this.authService.validateEmail(newEmail)

    if ((await this.countAttempt(request.user._id)) > MAX_ATTEMPTS_PER_DAY) {
      throw TOO_MANY()
    }

    const user = await this.loadUser(request.user._id)
    const reason = await this.ineligibleReason(user)
    if (reason === 'verified') throw ALREADY_VERIFIED()
    if (reason) throw CONTACT_SUPPORT()

    if (!(await bcrypt.compare(currentPassword, user.password))) {
      throw fail('Your password is incorrect.', HttpStatus.BAD_REQUEST)
    }

    if (newEmail === user.email) {
      throw fail('This is already your email.', HttpStatus.BAD_REQUEST)
    }

    if ((await this.countRecentChanges(user._id)) >= MAX_CHANGES_PER_DAY) {
      throw TOO_MANY()
    }

    if (await this.userRepository.existsBy({ email: newEmail })) throw IN_USE()

    if (await this.suppressionRepository.existsBy({ email: newEmail })) {
      throw fail(
        'We cannot deliver email to this address. Use a different email.',
        HttpStatus.BAD_REQUEST,
      )
    }

    // The history row claims a daily slot and makes older links without an address stale.
    const now = new Date()
    const history = await this.emailHistoryRepository.save(
      this.emailHistoryRepository.create({
        _id: randomBytes(12).toString('hex'),
        user: user._id,
        oldEmail: user.email,
        newEmail,
        source: 'user',
        reason: 'unverified-correction',
        oldEmailVerifiedAt: null,
        changedAt: now,
      }),
    )
    const release = () =>
      this.emailHistoryRepository.delete({ _id: history._id }).catch((e) => {
        this.logger.error(
          `Failed to remove email history row: ${e?.message ?? e}`,
        )
      })

    let matched: number
    try {
      if ((await this.countRecentChanges(user._id)) > MAX_CHANGES_PER_DAY) {
        throw TOO_MANY()
      }

      await Promise.all([
        this.emailVerificationRepository
          .createQueryBuilder()
          .update()
          .set({ expiresAt: now })
          .where('user = :user AND expiresAt > :now', { user: user._id, now })
          .execute(),
        this.passwordResetRepository
          .createQueryBuilder()
          .update()
          .set({ expiresAt: now })
          .where('user = :user AND expiresAt > :now', { user: user._id, now })
          .execute(),
      ])

      const result = await this.userRepository
        .createQueryBuilder()
        .update()
        .set({ email: newEmail })
        .where('_id = :id AND email = :email', {
          id: user._id,
          email: user.email,
        })
        .andWhere('emailVerifiedAt IS NULL')
        .andWhere('emailVerificationWaivedAt IS NULL')
        .execute()
      matched = result.affected ?? 0
    } catch (e) {
      await release()
      if (e?.code === 'ER_DUP_ENTRY' || e?.code === 11000) throw IN_USE()
      throw e
    }
    if (matched === 0) {
      await release()
      const current = await this.loadUser(user._id)
      if (current?.emailVerifiedAt || current?.emailVerificationWaivedAt) {
        throw ALREADY_VERIFIED()
      }
      throw fail(
        'Your email was just changed. Reload the page.',
        HttpStatus.CONFLICT,
      )
    }

    let result: string | undefined
    let limited = false
    try {
      result = await this.authService.sendVerificationLink(user, newEmail)
    } catch (e) {
      limited =
        e instanceof HttpException &&
        e.getStatus() === HttpStatus.TOO_MANY_REQUESTS
      this.logger.error(`Failed to send verification email: ${e?.message ?? e}`)
    }
    if (result === 'sent') {
      return {
        message: `We sent a verification link to ${newEmail}.`,
        email: newEmail,
        sent: true,
      }
    }
    return {
      message: limited
        ? `Your email is now ${newEmail}. You have reached the limit for verification emails. Try again tomorrow or contact support.`
        : `Your email is now ${newEmail}. Press resend to get the verification link.`,
      email: newEmail,
      sent: false,
    }
  }

  private countRecentChanges(userId: string) {
    return this.emailHistoryRepository
      .createQueryBuilder('history')
      .where('history.user = :user', { user: userId })
      .andWhere('history.source = :source', { source: 'user' })
      .andWhere('history.changedAt >= :since', {
        since: new Date(Date.now() - DAY_MS),
      })
      .getCount()
  }

  private loadUser(userId: IdLike) {
    return this.userRepository
      .createQueryBuilder('user')
      .addSelect(['user.password', 'user.emailVerificationWaivedAt'])
      .where('user._id = :id', { id: String(userId) })
      .getOne()
  }

  private async ineligibleReason(
    user: UserEntity | null,
  ): Promise<CorrectEmailIneligibleReason | null> {
    if (!user) return 'not_available'
    if (user.emailVerifiedAt || user.emailVerificationWaivedAt)
      return 'verified'
    const meta = (user.meta ?? {}) as Record<string, unknown>
    if (
      !user.password ||
      user.googleId ||
      user.isBanned ||
      user.accountDeletionRequestedAt ||
      meta.mergedInto ||
      meta.mergedFrom ||
      (user.role ?? UserRole.REGULAR) !== UserRole.REGULAR
    ) {
      return 'not_available'
    }
    return (await this.hasActivity(user._id)) ? 'has_activity' : null
  }

  // Account activity is spread across the tables owned by other domains.
  private async hasActivity(userId: string): Promise<boolean> {
    const checks = [
      ['devices', 'user_id'],
      ['api_keys', 'user'],
      ['sms', 'user_id'],
      ['sms_batches', 'user_id'],
      ['webhook_subscriptions', 'user_id'],
      ['subscriptions', 'user_id'],
      ['checkout_sessions', 'user_id'],
      ['checkout_attempts', 'user_id'],
      ['device_tombstones', 'user_id'],
      ['api_key_tombstones', 'user_id'],
    ] as const
    const predicates = checks
      .map(
        ([table, column]) =>
          `EXISTS (SELECT 1 FROM ${table} WHERE ${column} = ? LIMIT 1)`,
      )
      .join(' OR ')
    const rows = (await this.dataSource.query(
      `SELECT (${predicates}) AS has_activity`,
      checks.map(() => userId),
    )) as Array<{ has_activity: number | boolean }>
    return Boolean(Number(rows[0]?.has_activity))
  }

  // The expiry starts with the first attempt and resets after 24 hours.
  private async countAttempt(userId: IdLike): Promise<number> {
    const expiresInUs = DAY_MS * 1000
    await this.dataSource.query(
      `INSERT INTO email_correction_attempts (user_id, attempts, expires_at)
       VALUES (?, 1, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? MICROSECOND))
       ON DUPLICATE KEY UPDATE
         attempts = IF(expires_at <= UTC_TIMESTAMP(3), 1, attempts + 1),
         expires_at = IF(
           expires_at <= UTC_TIMESTAMP(3),
           DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? MICROSECOND),
           expires_at
         )`,
      [String(userId), expiresInUs, expiresInUs],
    )
    const rows = (await this.dataSource.query(
      'SELECT attempts FROM email_correction_attempts WHERE user_id = ?',
      [String(userId)],
    )) as Array<{ attempts: number | string }>
    if (!rows[0]) {
      throw new Error('Email correction attempt counter was not saved')
    }
    return Number(rows[0].attempts)
  }
}
