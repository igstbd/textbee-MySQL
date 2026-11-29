import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { USER_EMAIL_EXISTS_ERROR, UsersService } from '../users/users.service'
import { UserRollupService } from '../users/user-rollup.service'
import { sanitizeAttribution } from '../users/attribution'
import { AnalyticsService } from '../analytics/analytics.service'
import { JwtService } from '@nestjs/jwt'
import * as bcrypt from 'bcryptjs'
import { createHash, randomBytes, randomInt, randomUUID } from 'crypto'
import { InjectRepository } from '@nestjs/typeorm'
import { MoreThan, Repository } from 'typeorm'
import { ApiKeyEntity } from '../database/entities/api-key.entity'
import { ApiKeyTombstoneEntity } from '../database/entities/api-key-tombstone.entity'
import { PasswordResetEntity } from '../database/entities/password-reset.entity'
import { EmailVerificationEntity } from '../database/entities/email-verification.entity'
import { EmailHistoryEntity } from '../database/entities/email-history.entity'
import { UserEntity } from '../database/entities/user.entity'
import { DeviceEntity } from '../database/entities/gateway.entity'
import { API_KEY_DEVICE_WINDOW_MS } from '../gateway/api-key-usage'
import axios from 'axios'
import { MailService } from '../mail/mail.service'
import { TurnstileService } from '../common/turnstile.service'
import { pickLocation } from '../common/client-address'
import { RequestContext } from '../common/request-context'
import { RequestResetPasswordInputDTO, ResetPasswordInputDTO } from './auth.dto'
import { AccessFootprintService } from './access-footprint.service'
import { TemplatedResult } from '../mail/mail.service'

// Failed OTP submissions allowed against a single password reset record.
const MAX_PASSWORD_RESET_ATTEMPTS = 5

// Verification emails per day, per address and across all addresses.
const MAX_VERIFICATION_EMAILS_PER_ADDRESS = 5
const MAX_VERIFICATION_EMAILS_PER_USER = 8

export const API_KEY_PREFIX = 'txb_'
type IdLike = string | { toString(): string }
const API_KEY_BODY_LENGTH = 32
const API_KEY_BODY_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

// The legacy lookup goes by the first 17 characters of a key. Every key it
// can find starts like a UUID or like a key in the current format.
const LEGACY_LOOKUP_KEY_START =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{3}|txb_[A-Za-z0-9]{13})/

export function canUseLegacyKeyLookup(apiKeyString: string): boolean {
  return LEGACY_LOOKUP_KEY_START.test(apiKeyString)
}

// For register and login, which hold the hash in memory before responding.
export const withoutPassword = <T extends { password?: string }>(user: T) => {
  const source =
    'toObject' in user && typeof user.toObject === 'function'
      ? user.toObject()
      : user
  const safe = { ...source }
  delete safe.password
  return safe
}

const googleAccountConflict = () =>
  new HttpException(
    {
      error:
        'This email is linked to another Google account. Sign in with your password or reset it.',
    },
    HttpStatus.CONFLICT,
  )

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private readonly userRollup: UserRollupService,
    private jwtService: JwtService,
    @InjectRepository(ApiKeyEntity)
    private apiKeyRepository: Repository<ApiKeyEntity>,
    @InjectRepository(ApiKeyTombstoneEntity)
    private apiKeyTombstoneRepository: Repository<ApiKeyTombstoneEntity>,
    @InjectRepository(PasswordResetEntity)
    private passwordResetRepository: Repository<PasswordResetEntity>,
    private accessFootprintService: AccessFootprintService,
    @InjectRepository(EmailVerificationEntity)
    private emailVerificationRepository: Repository<EmailVerificationEntity>,
    private readonly mailService: MailService,
    private readonly turnstileService: TurnstileService,
    private readonly analyticsService: AnalyticsService,
    @InjectRepository(EmailHistoryEntity)
    private emailHistoryRepository: Repository<EmailHistoryEntity>,
    @InjectRepository(DeviceEntity)
    private deviceRepository: Repository<DeviceEntity>,
  ) {}

  async login(userData: any, requestContext?: RequestContext) {
    await this.turnstileService.verify(userData.turnstileToken)

    if (typeof userData.email !== 'string') {
      throw new HttpException(
        { error: 'Invalid credentials' },
        HttpStatus.UNAUTHORIZED,
      )
    }

    const user = await this.usersService.findOneWithPassword({
      email: userData.email.trim(),
    })
    if (!user) {
      throw new HttpException(
        { error: 'Invalid credentials' },
        HttpStatus.UNAUTHORIZED,
      )
    }

    // Accounts created with Google have no stored password.
    if (
      !userData.password ||
      !user.password ||
      !(await bcrypt.compare(userData.password, user.password))
    ) {
      throw new HttpException(
        { error: 'Invalid credentials' },
        HttpStatus.UNAUTHORIZED,
      )
    }

    user.lastLoginAt = new Date()
    this.usersService.touchClient(user, requestContext?.userAgent)
    await this.usersService.save(user)

    const payload = { email: user.email, sub: user._id }
    return {
      accessToken: this.jwtService.sign(payload),
      user: withoutPassword(user),
    }
  }

  // tokeninfo only proves Google signed the token, not that it was issued for
  // this app, so the audience and the verified-email flag are checked here.
  private assertGoogleTokenIsForThisApp(tokenInfo: {
    aud?: string
    email_verified?: boolean | string
  }) {
    const allowedAudiences = (process.env.GOOGLE_CLIENT_ID ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)

    if (!allowedAudiences.length) {
      // Unset in this environment: log rather than reject, so a missing config
      // value cannot take Google sign-in down. Set GOOGLE_CLIENT_ID to enable.
      console.error(
        'loginWithGoogle: GOOGLE_CLIENT_ID is not set, skipping audience check',
      )
    } else if (!allowedAudiences.includes(tokenInfo.aud)) {
      throw new HttpException(
        { error: 'Unauthorized' },
        HttpStatus.UNAUTHORIZED,
      )
    }

    if (
      tokenInfo.email_verified !== true &&
      tokenInfo.email_verified !== 'true'
    ) {
      throw new HttpException(
        { error: 'Google account email is not verified' },
        HttpStatus.UNAUTHORIZED,
      )
    }
  }

  async loginWithGoogle(
    idToken: string,
    signupContext?: RequestContext & { attribution?: unknown },
  ) {
    const response = await axios.get(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(
        idToken,
      )}`,
    )

    this.assertGoogleTokenIsForThisApp(response.data)

    const { sub: googleId, name, email, picture } = response.data
    if (
      typeof googleId !== 'string' ||
      !googleId ||
      typeof email !== 'string' ||
      !email.trim()
    ) {
      throw new HttpException(
        { error: 'Unauthorized' },
        HttpStatus.UNAUTHORIZED,
      )
    }
    const profile = {
      googleId,
      email: email.trim().toLowerCase(),
      name,
      picture,
    }

    let result: { user: UserEntity; isNewUser: boolean } | null
    try {
      result = await this.findOrCreateGoogleUser(profile, signupContext)
    } catch (e) {
      // A concurrent first sign-in created or linked the account first.
      const isDuplicate =
        e?.code === 11000 ||
        e?.code === 'ER_DUP_ENTRY' ||
        (e instanceof HttpException &&
          e.getStatus() === HttpStatus.BAD_REQUEST &&
          (e.getResponse() as { error?: unknown })?.error ===
            USER_EMAIL_EXISTS_ERROR)
      if (!isDuplicate) throw e
      result = null
    }
    // No result: the account changed after it was read, so look it up once more.
    if (!result) {
      result = await this.findOrCreateGoogleUser(profile, signupContext)
    }
    if (!result) throw googleAccountConflict()
    const { user, isNewUser } = result

    if (isNewUser) {
      this.analyticsService.userRegistered(user as any, signupContext)
    }

    const payload = { email: user.email, sub: user._id }
    return {
      accessToken: this.jwtService.sign(payload),
      user: withoutPassword(user),
      isNewUser,
    }
  }

  private async findOrCreateGoogleUser(
    profile: { googleId: string; email: string; name: string; picture: string },
    signupContext?: RequestContext & { attribution?: unknown },
  ): Promise<{ user: UserEntity; isNewUser: boolean } | null> {
    const { googleId, email, name, picture } = profile
    let isNewUser = false
    const linked = await this.usersService.find(
      { googleId, 'meta.mergedInto': { $exists: false } },
      { sort: { lastLoginAt: -1 }, limit: 5 },
    )
    let user =
      linked.find((candidate) => candidate.email?.toLowerCase() === email) ??
      linked[0] ??
      null

    if (user) {
      if (!user.emailVerifiedAt && user.email?.toLowerCase() === email) {
        user.emailVerifiedAt = new Date()
      }
    } else {
      user = await this.usersService.findOne({ email })

      if (!user) {
        // Attribution is sent on every sign-in, applied only to a new account.
        user = await this.usersService.create({
          name,
          email,
          googleId,
          emailVerifiedAt: new Date(),
          attribution: sanitizeAttribution(signupContext?.attribution),
          userAgent: signupContext?.userAgent,
          country: signupContext?.country,
          location: pickLocation(signupContext),
        })
        isNewUser = true
      } else if (user.googleId && user.googleId !== googleId) {
        throw googleAccountConflict()
      } else if (!user.googleId) {
        const now = new Date()
        const unverified = !user.emailVerifiedAt
        // An unproven address loses its password and open links, unless waived.
        const clearCredentials =
          unverified &&
          !(await this.usersService.findOne({
            _id: user._id,
            emailVerificationWaivedAt: { $ne: null },
          }))
        const isLinked = await this.usersService.linkGoogleAccount(
          user._id,
          email,
          googleId,
          {
            verifiedAt: unverified ? now : undefined,
            removePassword: clearCredentials,
          },
        )
        if (!isLinked) return null

        if (clearCredentials) {
          await Promise.all([
            this.passwordResetRepository
              .createQueryBuilder()
              .update()
              .set({ expiresAt: now })
              .where('user = :user AND expiresAt > :now', {
                user: user._id,
                now,
              })
              .execute(),
            this.emailVerificationRepository
              .createQueryBuilder()
              .update()
              .set({ expiresAt: now })
              .where('user = :user AND expiresAt > :now', {
                user: user._id,
                now,
              })
              .execute(),
          ])
        }

        // Already written by the link, so the save below does not send them.
        user.googleId = googleId
        if (unverified) {
          user.emailVerifiedAt = now
        }
      }
    }

    if (user.name !== name) {
      user.name = name
    }

    if (user.avatar !== picture) {
      user.avatar = picture
    }

    user.lastLoginAt = new Date()
    if (!isNewUser) {
      this.usersService.touchClient(user, signupContext?.userAgent)
    }
    await this.usersService.save(user)

    return { user, isNewUser }
  }

  async register(userData: any, requestContext?: RequestContext) {
    await this.turnstileService.verify(userData.turnstileToken)

    if (typeof userData.email !== 'string') {
      throw new HttpException(
        { error: 'Invalid email' },
        HttpStatus.BAD_REQUEST,
      )
    }
    const email = userData.email.trim()

    const existingUser = await this.usersService.findOne({ email })
    if (existingUser) {
      throw new HttpException(
        { error: 'User already exists, please login instead' },
        HttpStatus.BAD_REQUEST,
      )
    }

    await this.validateEmail(email)
    await this.validatePassword(userData.password)

    const hashedPassword = await bcrypt.hash(userData.password, 10)
    // Named explicitly rather than spread: the request body is attacker
    // controlled and there is no global ValidationPipe, so spreading it would
    // let any field reach the document.
    const user = await this.usersService.create({
      name: userData.name,
      email,
      phone: userData.phone,
      password: hashedPassword,
      marketingOptIn: userData.marketingOptIn === true,
      attribution: sanitizeAttribution(userData.attribution),
      userAgent: requestContext?.userAgent,
      country: requestContext?.country,
      location: pickLocation(requestContext),
    })

    user.lastLoginAt = new Date()
    await this.usersService.save(user)

    this.analyticsService.userRegistered(user as any, requestContext)

    this.sendEmailVerificationEmail(user).catch((e) => {
      console.log('Failed to send email verification email')
      console.log(e)
    })

    const payload = { email: user.email, sub: user._id }

    return {
      accessToken: this.jwtService.sign(payload),
      user: withoutPassword(user),
    }
  }

  async requestResetPassword({
    email,
    turnstileToken,
  }: RequestResetPasswordInputDTO) {
    await this.turnstileService.verify(turnstileToken)

    // Both branches below return this, so the response says nothing about
    // whether the address is registered.
    const acceptedResponse = {
      message: 'If email is found you will receive a password reset email',
    }

    // Guards against a non-string reaching the query as a filter operator.
    if (typeof email !== 'string') {
      return acceptedResponse
    }

    const user = await this.usersService.findOne({ email })
    if (!user) {
      return acceptedResponse
    }

    // Check if user has requested password reset more than 5 times in the last 24 hours
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const resetCount = await this.passwordResetRepository
      .createQueryBuilder('reset')
      .where('reset.user = :user', { user: user._id })
      .andWhere('reset.createdAt >= :createdAfter', {
        createdAfter: twentyFourHoursAgo,
      })
      .getCount()

    if (resetCount >= 5) {
      throw new HttpException(
        { error: 'Too many password reset requests. Please try again later.' },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    const otp = randomInt(100000, 1000000).toString()
    const expiresAt = new Date(Date.now() + 20 * 60 * 1000)

    const hashedOtp = await bcrypt.hash(otp, 10)
    const passwordReset = this.passwordResetRepository.create({
      _id: randomBytes(12).toString('hex'),
      user: user._id,
      email: user.email,
      otp: hashedOtp,
      expiresAt,
    })
    await this.passwordResetRepository.save(passwordReset)

    const resetUrl = `${process.env.FRONTEND_URL || 'https://textbee.dev'}/reset-password?email=${encodeURIComponent(user.email)}&otp=${otp}`

    await this.mailService.sendTemplated({
      key: 'T2',
      userId: user._id,
      to: user.email,
      vars: { resetUrl, otp, linkTtl: '20 minutes' },
      redactVars: ['resetUrl', 'otp'],
    })

    return acceptedResponse
  }

  async resetPassword({ email, otp, newPassword }: ResetPasswordInputDTO) {
    // Matches the other failure paths below so an unknown address is not
    // distinguishable from a bad code.
    const invalidOtp = new HttpException(
      { error: 'Invalid OTP' },
      HttpStatus.BAD_REQUEST,
    )

    if (typeof email !== 'string') {
      throw invalidOtp
    }

    const user = await this.usersService.findOne({ email })
    if (!user) {
      throw invalidOtp
    }
    const latestReset = await this.passwordResetRepository.findOne({
      where: { user: user._id, expiresAt: MoreThan(new Date()) },
      order: { createdAt: 'DESC' },
    })

    if (!latestReset) {
      throw new HttpException({ error: 'Invalid OTP' }, HttpStatus.BAD_REQUEST)
    }

    // Older rows carry no address: they hold only if the email has not changed since.
    const isStale = latestReset.email
      ? latestReset.email !== user.email
      : await this.emailHistoryRepository
          .createQueryBuilder('history')
          .where('history.user = :user', { user: user._id })
          .andWhere('history.changedAt > :createdAt', {
            createdAt: latestReset.createdAt ?? new Date(0),
          })
          .getExists()
    if (isStale) {
      throw invalidOtp
    }

    // Claim an attempt atomically so concurrent guesses cannot all read the
    // same count and slip past the cap. A null result means the record is
    // already locked out and a fresh reset request is required.
    const claimed = await this.passwordResetRepository
      .createQueryBuilder()
      .update()
      .set({ attempts: () => 'attempts + 1' })
      .where('_id = :id', { id: latestReset._id })
      .andWhere('expiresAt > :now', { now: new Date() })
      .andWhere('attempts < :maxAttempts', {
        maxAttempts: MAX_PASSWORD_RESET_ATTEMPTS,
      })
      .execute()
    const passwordReset =
      claimed.affected === 1
        ? await this.passwordResetRepository.findOneBy({ _id: latestReset._id })
        : null

    if (!passwordReset || !(await bcrypt.compare(otp, passwordReset.otp))) {
      throw new HttpException({ error: 'Invalid OTP' }, HttpStatus.BAD_REQUEST)
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10)
    user.password = hashedPassword
    await this.usersService.save(user)

    passwordReset.expiresAt = new Date(Date.now())
    await this.passwordResetRepository.save(passwordReset)

    this.mailService
      .sendTemplated({ key: 'T3', userId: user._id, to: user.email })
      .catch((e) => {
        console.log('Failed to send password changed email', e?.message)
      })

    return { message: 'Password reset successfully' }
  }

  async updateProfile(
    input: { name: string; phone: string },
    user: UserEntity,
  ) {
    return this.usersService.updateProfile(input, user)
  }

  async changePassword(
    input: { oldPassword: string; newPassword: string },
    user: UserEntity,
  ) {
    const userToUpdate = await this.usersService.findOneWithPassword({
      _id: user._id,
    })
    if (!userToUpdate) {
      throw new HttpException({ error: 'User not found' }, HttpStatus.NOT_FOUND)
    }
    if (
      !input.oldPassword ||
      !userToUpdate.password ||
      !(await bcrypt.compare(input.oldPassword, userToUpdate.password))
    ) {
      throw new HttpException(
        { error: 'Invalid old password' },
        HttpStatus.BAD_REQUEST,
      )
    }

    await this.validatePassword(input.newPassword)

    const hashedPassword = await bcrypt.hash(input.newPassword, 10)
    userToUpdate.password = hashedPassword
    await this.usersService.save(userToUpdate)
  }

  async sendEmailVerificationEmail(user: UserEntity) {
    await this.sendVerificationLink(user, user.email)
    return { message: 'Email verification email sent' }
  }

  /** Mails a T1 link bound to `email`, within the per-address and per-user limits. */
  async sendVerificationLink(
    user: { _id?: string; email: string },
    email: string,
  ): Promise<TemplatedResult> {
    const createdAfter = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const [forAddress, forUser] = await Promise.all([
      this.emailVerificationRepository
        .createQueryBuilder('verification')
        .where('verification.user = :user', { user: user._id })
        .andWhere('verification.createdAt >= :createdAfter', { createdAfter })
        .andWhere(
          '(verification.source IS NULL OR verification.source <> :reminder)',
          {
            reminder: 'reminder',
          },
        )
        .andWhere(
          email === user.email
            ? '(verification.email = :email OR verification.email IS NULL)'
            : 'verification.email = :email',
          { email },
        )
        .getCount(),
      this.emailVerificationRepository
        .createQueryBuilder('verification')
        .where('verification.user = :user', { user: user._id })
        .andWhere('verification.createdAt >= :createdAfter', { createdAfter })
        .andWhere(
          '(verification.source IS NULL OR verification.source <> :reminder)',
          {
            reminder: 'reminder',
          },
        )
        .getCount(),
    ])

    if (
      forAddress >= MAX_VERIFICATION_EMAILS_PER_ADDRESS ||
      forUser >= MAX_VERIFICATION_EMAILS_PER_USER
    ) {
      throw new HttpException(
        {
          error:
            'Too many email verification requests. Please try again later.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    const verificationUrl = await this.mintEmailVerificationLink(user, email)

    return this.mailService.sendTemplated({
      key: 'T1',
      userId: user._id,
      to: email,
      vars: { verificationUrl, linkTtl: '20 minutes' },
      redactVars: ['verificationUrl'],
    })
  }

  /** Stores a new hashed verification code for `email` and returns its link. */
  async mintEmailVerificationLink(
    user: { _id?: string },
    email: string,
    {
      lifetimeMs = 20 * 60 * 1000,
      source,
    }: { lifetimeMs?: number; source?: 'reminder' } = {},
  ): Promise<string> {
    const verificationCode = randomUUID()
    const hashedVerificationCode = await bcrypt.hash(verificationCode, 10)

    await this.emailVerificationRepository.save(
      this.emailVerificationRepository.create({
        _id: randomBytes(12).toString('hex'),
        user: user._id,
        email,
        verificationCode: hashedVerificationCode,
        expiresAt: new Date(Date.now() + lifetimeMs),
        ...(source && { source }),
      }),
    )

    return `${process.env.FRONTEND_URL || 'https://textbee.dev'}/verify-email?userId=${user._id}&verificationCode=${verificationCode}`
  }

  async verifyEmail({ userId, verificationCode }) {
    const user = await this.usersService.findOne({ _id: userId })
    if (!user) {
      throw new HttpException({ error: 'User not found' }, HttpStatus.NOT_FOUND)
    }
    const emailVerification = await this.emailVerificationRepository.findOne({
      where: { user: user._id, expiresAt: MoreThan(new Date()) },
      order: { createdAt: 'DESC' },
    })
    if (
      !emailVerification ||
      !bcrypt.compareSync(verificationCode, emailVerification.verificationCode)
    ) {
      throw new HttpException(
        { error: 'Invalid verification code' },
        HttpStatus.BAD_REQUEST,
      )
    }

    if (user.emailVerifiedAt) {
      return { message: 'Email already verified' }
    }

    const staleLink = new HttpException(
      {
        error: 'This link is for a previous email address. Request a new link.',
      },
      HttpStatus.BAD_REQUEST,
    )

    // Older rows carry no address: they hold only if the email has not changed since.
    const linkEmail = emailVerification.email ?? user.email
    const isStale = emailVerification.email
      ? emailVerification.email !== user.email
      : await this.emailHistoryRepository
          .createQueryBuilder('history')
          .where('history.user = :user', { user: user._id })
          .andWhere('history.changedAt > :createdAt', {
            createdAt: emailVerification.createdAt ?? new Date(0),
          })
          .getExists()
    if (isStale) {
      throw staleLink
    }

    // Conditional on the address, so a change landing after the read cannot be verified.
    if (!(await this.usersService.markEmailVerified(user._id, linkEmail))) {
      const current = await this.usersService.findOne({ _id: user._id })
      if (current?.emailVerifiedAt) {
        return { message: 'Email already verified' }
      }
      throw staleLink
    }

    return { message: 'Email verified successfully' }
  }

  private sha256(value: string): string {
    return createHash('sha256').update(value).digest('hex')
  }

  private generateApiKeyString(): string {
    let body = ''
    for (let i = 0; i < API_KEY_BODY_LENGTH; i++) {
      body += API_KEY_BODY_ALPHABET[randomInt(API_KEY_BODY_ALPHABET.length)]
    }
    return `${API_KEY_PREFIX}${body}`
  }

  async generateApiKey(currentUser: UserEntity, name?: string) {
    const apiKey = this.generateApiKeyString()
    const hashedApiKey = await bcrypt.hash(apiKey, 10)

    const label = typeof name === 'string' ? name.trim() : ''
    const newApiKey = this.apiKeyRepository.create({
      _id: randomBytes(12).toString('hex'),
      apiKey: apiKey.substr(0, 17) + '*'.repeat(18),
      hashedApiKey,
      hashedApiKeySha256: this.sha256(apiKey),
      user: String(currentUser._id),
      ...(label ? { name: label.slice(0, 255) } : {}),
    })

    await this.apiKeyRepository.save(newApiKey)

    // Activation milestone. Fire and forget: a reporting write must not fail
    // the call that just handed the caller a key they cannot see again.
    this.usersService
      .markMilestone(currentUser._id, 'firstApiKeyAt')
      .catch(() => undefined)

    this.userRollup.refreshQuietly(currentUser._id)

    return { apiKey, message: 'Save this key, it wont be shown again ;)' }
  }

  /**
   * Resolves a presented key to its active ApiKey document, or null.
   * Fast path is a single indexed sha256 lookup. Keys issued before the
   * migration fall back to bcrypt once, then backfill themselves. The
   * fallback runs only for a key that starts like a stored legacy key.
   */
  async verifyApiKey(apiKeyString: string): Promise<ApiKeyEntity | null> {
    if (!apiKeyString || typeof apiKeyString !== 'string') {
      return null
    }

    const hashedApiKeySha256 = this.sha256(apiKeyString)
    const byHash = await this.apiKeyRepository
      .createQueryBuilder('key')
      .addSelect('key.hashedApiKeySha256')
      .where('key.hashedApiKeySha256 = :hash', { hash: hashedApiKeySha256 })
      .getOne()
    if (byHash) {
      // A hash match identifies the key outright, so a revoked hit is final.
      return byHash.revokedAt ? null : byHash
    }

    // Keys stored before the sha256 hash all start with one of these formats
    if (!canUseLegacyKeyLookup(apiKeyString)) {
      return null
    }

    const legacyApiKey = await this.findActiveApiKeyByClientKey(apiKeyString)
    if (
      !legacyApiKey?.hashedApiKey ||
      legacyApiKey.revokedAt ||
      !(await bcrypt.compare(apiKeyString, legacyApiKey.hashedApiKey))
    ) {
      return null
    }

    this.apiKeyRepository
      .update({ _id: legacyApiKey._id }, { hashedApiKeySha256 })
      .catch((e) => {
        console.log('Failed to backfill api key sha256 hash')
        console.log(e)
      })

    return legacyApiKey
  }

  async getUserApiKeys(currentUser: { _id?: IdLike }, statusParam?: string) {
    const normalized =
      statusParam === undefined || statusParam === '' ? 'active' : statusParam
    if (!['active', 'revoked', 'all'].includes(normalized)) {
      throw new HttpException(
        { error: 'Invalid status. Use active, revoked, or all.' },
        HttpStatus.BAD_REQUEST,
      )
    }
    const status = normalized as 'active' | 'revoked' | 'all'

    const query = this.apiKeyRepository
      .createQueryBuilder('key')
      .where('key.user = :user', { user: currentUser._id })
      .orderBy('key.createdAt', 'DESC')
    if (status === 'active') query.andWhere('key.revokedAt IS NULL')
    if (status === 'revoked') query.andWhere('key.revokedAt IS NOT NULL')
    return query.getMany()
  }

  // Each active key also lists the devices that use it and reported in the last 7 days
  async getUserApiKeysWithDevices(
    currentUser: { _id?: IdLike },
    statusParam?: string,
  ) {
    const apiKeys = await this.getUserApiKeys(currentUser, statusParam)
    const activeKeyIds = apiKeys
      .filter((apiKey) => !apiKey.revokedAt)
      .map((apiKey) => apiKey._id)
    if (activeKeyIds.length === 0) return apiKeys

    const devices = await this.deviceRepository
      .createQueryBuilder('device')
      .select([
        'device._id',
        'device.name',
        'device.brand',
        'device.model',
        'device.lastHeartbeat',
      ])
      .addSelect('device.apiKey')
      .where('device.user = :user', { user: String(currentUser._id) })
      .andWhere('device.apiKey IN (:...ids)', { ids: activeKeyIds })
      .andWhere('device.lastHeartbeat >= :recent', {
        recent: new Date(Date.now() - API_KEY_DEVICE_WINDOW_MS),
      })
      .orderBy('device.lastHeartbeat', 'DESC')
      .getMany()

    return apiKeys.map((apiKey) =>
      apiKey.revokedAt
        ? apiKey
        : {
            ...apiKey,
            devices: devices
              .filter((device) => String(device.apiKey) === String(apiKey._id))
              .map((device) => ({
                _id: device._id,
                name: device.name,
                brand: device.brand,
                model: device.model,
                lastHeartbeat: device.lastHeartbeat,
              })),
          },
    )
  }

  /** The ids among apiKeyIds that are keys of this user and not revoked. */
  async findActiveApiKeyIds(
    userId: IdLike,
    apiKeyIds: IdLike[],
  ): Promise<Set<string>> {
    if (!apiKeyIds.length) return new Set()
    const active = await this.apiKeyRepository
      .createQueryBuilder('key')
      .select('key._id')
      .where('key._id IN (:...ids)', { ids: apiKeyIds.map(String) })
      .andWhere('key.user = :user', { user: String(userId) })
      .andWhere('key.revokedAt IS NULL')
      .getMany()
    return new Set(active.map((apiKey) => apiKey._id))
  }

  async findApiKey(params) {
    return this.apiKeyRepository.findOneBy(params)
  }

  /** Prefer exact masked match (see generateApiKey); fall back to legacy prefix regex. */
  async findActiveApiKeyByClientKey(apiKeyString: string) {
    const prefix = apiKeyString.substring(0, 17)
    const masked = `${prefix}${'*'.repeat(18)}`
    const byMasked = await this.apiKeyRepository
      .createQueryBuilder('key')
      .addSelect('key.hashedApiKey')
      .where('key.apiKey = :apiKey', { apiKey: masked })
      .andWhere('key.revokedAt IS NULL')
      .getOne()
    if (byMasked) {
      return byMasked
    }
    return this.apiKeyRepository
      .createQueryBuilder('key')
      .addSelect('key.hashedApiKey')
      .where('key.apiKey LIKE :prefix', { prefix: `${prefix}%` })
      .andWhere('key.revokedAt IS NULL')
      .getOne()
  }

  async findApiKeyById(apiKeyId: string) {
    if (!/^[a-f\d]{24}$/i.test(apiKeyId)) return null
    return this.apiKeyRepository.findOneBy({ _id: apiKeyId.toLowerCase() })
  }

  async deleteApiKey(apiKeyId: string) {
    // Cast first: the id comes from the route, so it reaches the query as an
    // a database id or not at all.
    const id = /^[a-f\d]{24}$/i.test(apiKeyId) ? apiKeyId.toLowerCase() : null
    const apiKey = id
      ? await this.apiKeyRepository
          .createQueryBuilder('key')
          .addSelect(['key.hashedApiKey', 'key.hashedApiKeySha256'])
          .where('key._id = :id', { id })
          .getOne()
      : null
    if (!apiKey) {
      throw new HttpException(
        {
          error: 'Api key not found',
        },
        HttpStatus.NOT_FOUND,
      )
    }
    if (!apiKey.revokedAt) {
      throw new HttpException(
        { error: 'Revoke this API key before you can delete it' },
        HttpStatus.BAD_REQUEST,
      )
    }

    const written = await this.apiKeyTombstoneRepository
      .createQueryBuilder()
      .insert()
      .values({
        apiKeyId: id,
        userId: apiKey.user,
        deletedAt: new Date(),
        apiKey: apiKey as unknown as Record<string, unknown>,
      })
      .orIgnore()
      .execute()

    try {
      await this.apiKeyRepository.delete({ _id: id })
    } catch (error) {
      // The record must not outlive a delete that did not happen, or the key
      // reads as gone while it still exists. Only a record this call created
      // is taken back, and only while the key is still there: an error raised
      // after the delete landed leaves the record alone, since that is the
      // only copy of the key left.
      const tombstoneCreated =
        Number(written.raw?.affectedRows ?? written.identifiers?.length ?? 0) >
        0
      if (
        tombstoneCreated &&
        (await this.apiKeyRepository.existsBy({ _id: id }))
      ) {
        await this.apiKeyTombstoneRepository.delete({ apiKeyId: id })
      }
      throw error
    }
  }

  async revokeApiKey(apiKeyId: string) {
    const apiKey = await this.findApiKeyById(apiKeyId)
    if (!apiKey) {
      throw new HttpException(
        { error: 'Api key not found' },
        HttpStatus.NOT_FOUND,
      )
    }
    apiKey.revokedAt = new Date()
    await this.apiKeyRepository.save(apiKey)

    // Only revoking changes the live key count. Deleting one requires it to be
    // revoked already, so that path cannot move the number.
    this.userRollup.refreshQuietly(apiKey.user as any)
  }

  async renameApiKey(apiKeyId: string, name: string) {
    const apiKey = await this.findApiKeyById(apiKeyId)
    if (!apiKey) {
      throw new HttpException(
        { error: 'Api key not found' },
        HttpStatus.NOT_FOUND,
      )
    }
    apiKey.name = name
    await this.apiKeyRepository.save(apiKey)
  }

  /**
   * Runs on every authenticated request from the guards, never awaited.
   *
   * Two things are recorded: how much a key is used, and the distinct origins
   * the account is reached from. Neither may fail a request.
   */
  async trackAccessLog({ request }) {
    const { apiKey } = request

    if (apiKey) {
      this.apiKeyRepository
        .createQueryBuilder()
        .update(ApiKeyEntity)
        .set({
          usageCount: () => 'usage_count + 1',
          lastUsedAt: new Date(),
        })
        .where('_id = :id', { id: String(apiKey._id) })
        .execute()
        .catch((e) => {
          console.log('Failed to update api key usage count')
          console.log(e)
        })
    }

    this.accessFootprintService.record({ request })
  }

  async validateEmail(email: string) {
    // Anchored, with character classes that cannot overlap, and bounded by the
    // RFC length limit. The previous pattern was unanchored \S+@\S+\.\S+,
    // whose repeated \S+ groups backtrack polynomially on a long run of
    // non-space characters. Registration is unauthenticated and accepts a large
    // body, so that was reachable by anyone.
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    const candidate = typeof email === 'string' ? email.trim() : ''

    if (candidate.length > 254 || !re.test(candidate)) {
      throw new HttpException(
        { error: 'Invalid email' },
        HttpStatus.BAD_REQUEST,
      )
    }
  }
  async validatePassword(password: string) {
    if (password.length < 6 || password.length > 128) {
      throw new HttpException(
        { error: 'Password must be between 6 and 128 characters' },
        HttpStatus.BAD_REQUEST,
      )
    }
  }
}
