import { randomBytes } from 'node:crypto'
import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { UserEntity } from '../database/entities/user.entity'
import { UpdateOnboardingDTO } from '../auth/auth.dto'
import {
  ONBOARDING_OPTIONAL_STEP_IDS,
  ONBOARDING_STEP_ORDER,
} from './onboarding.constants'
import { AttributionInput, normalizeSignupSource } from './attribution'
import { classifyDevice, describeClient } from '../common/user-agent'
import { ClientLocation } from '../common/client-address'

export const USER_EMAIL_EXISTS_ERROR = 'user exists with the same email'

export type UserMilestoneField =
  'firstDeviceAt' | 'firstApiKeyAt' | 'firstSmsAt' | 'firstPaidAt'

type UserId = string | { toString(): string }

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
  ) {}

  private query(params: Record<string, unknown> = {}) {
    const query = this.userRepository.createQueryBuilder('user')

    for (const [field, rawValue] of Object.entries(params)) {
      const isJsonPath = field.includes('.')
      const [root, ...nested] = field.split('.')
      const column = isJsonPath
        ? `JSON_EXTRACT(user.${root}, :path_${field.replaceAll('.', '_')})`
        : `user.${field === '_id' ? '_id' : field}`
      const parameter = `value_${field.replaceAll('.', '_')}`
      const path = `$.${nested.join('.')}`
      const objectIdLike = rawValue as { toHexString?: () => string } | null
      const value =
        objectIdLike && typeof objectIdLike.toHexString === 'function'
          ? objectIdLike.toHexString()
          : rawValue

      if (isJsonPath) {
        query.setParameter(`path_${field.replaceAll('.', '_')}`, path)
      }

      if (value && typeof value === 'object' && '$exists' in value) {
        const exists = Boolean(value.$exists)
        query.andWhere(`${column} IS ${exists ? 'NOT ' : ''}NULL`)
      } else if (value && typeof value === 'object' && '$ne' in value) {
        if (value.$ne === null) {
          query.andWhere(`${column} IS NOT NULL`)
        } else {
          query.andWhere(`${column} <> :${parameter}`, {
            [parameter]: value.$ne,
          })
        }
      } else if (value === null) {
        query.andWhere(`${column} IS NULL`)
      } else {
        query.andWhere(`${column} = :${parameter}`, {
          [parameter]: value,
        })
      }
    }

    return query
  }

  async findOne(params: Record<string, unknown>): Promise<UserEntity | null> {
    return this.query(params).getOne()
  }

  async find(
    params: Record<string, unknown>,
    options: { sort?: Record<string, 1 | -1>; limit?: number } = {},
  ): Promise<UserEntity[]> {
    const query = this.query(params)
    for (const [field, direction] of Object.entries(options.sort ?? {})) {
      query.addOrderBy(`user.${field}`, direction === 1 ? 'ASC' : 'DESC')
    }
    if (options.limit !== undefined) query.take(options.limit)
    return query.getMany()
  }

  // Only for flows that verify a password. Never return this to a client.
  async findOneWithPassword(
    params: Record<string, unknown>,
  ): Promise<UserEntity | null> {
    return this.query(params).addSelect('user.password').getOne()
  }

  async findAll(): Promise<UserEntity[]> {
    return this.userRepository.find()
  }

  async save(user: UserEntity): Promise<UserEntity> {
    return this.userRepository.save(user)
  }

  async create({
    name,
    email,
    password,
    phone,
    marketingOptIn,
    attribution,
    userAgent,
    country,
    location,
    googleId,
    emailVerifiedAt,
  }: {
    name: string
    email: string
    password?: string
    googleId?: string
    emailVerifiedAt?: Date
    phone?: string
    marketingOptIn?: boolean
    attribution?: AttributionInput
    userAgent?: string
    country?: string
    location?: ClientLocation
  }) {
    const client = describeClient(userAgent)
    const newUser = this.userRepository.create({
      _id: randomBytes(12).toString('hex'),
      name,
      email: email.trim().toLowerCase(),
      password,
      phone: phone?.trim(),
      marketingOptIn: marketingOptIn ?? false,
      attribution,
      signupSource: normalizeSignupSource(attribution),
      signupDevice: classifyDevice(userAgent),
      signupCountry: country,
      ...(location && {
        signupLocation: { ...(country && { country }), ...location },
      }),
      ...(client && { client: { signup: client, last: client } }),
      ...(googleId && { googleId }),
      ...(emailVerifiedAt && { emailVerifiedAt }),
      access: { countries: [], channels: [], addressesSeen: 0 },
      milestones: {},
      rollup: {},
      onboarding: { currentStepId: 'verify_email', skippedStepIds: [] },
    })

    try {
      return await this.userRepository.save(newUser)
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') {
        throw new HttpException(
          { error: USER_EMAIL_EXISTS_ERROR },
          HttpStatus.BAD_REQUEST,
        )
      }
      throw error
    }
  }

  /**
   * Links a Google account only while the account still holds `email` and has
   * no link. With `verifiedAt` the account must also still be unverified.
   */
  async linkGoogleAccount(
    userId: UserId,
    email: string,
    googleId: string,
    {
      verifiedAt,
      removePassword = false,
    }: { verifiedAt?: Date; removePassword?: boolean } = {},
  ): Promise<boolean> {
    const update: Partial<UserEntity> = {
      googleId,
      ...(verifiedAt && { emailVerifiedAt: verifiedAt }),
      ...(removePassword && { password: null }),
    }
    const result = await this.userRepository
      .createQueryBuilder()
      .update(UserEntity)
      .set(update)
      .where('_id = :id', { id: userId.toString() })
      .andWhere('email = :email', { email })
      .andWhere('googleId IS NULL')
      .andWhere(verifiedAt ? 'emailVerifiedAt IS NULL' : '1 = 1')
      .execute()
    return result.affected === 1
  }

  /**
   * Stamps a milestone the first time it happens and never again. The
   * $exists filter does that in one write, so callers can fire a conversion
   * event on the returned true without reading the user first, and a repeated
   * call (every app launch re-registers a device) is a no-op.
   */
  async markMilestone(
    userId: UserId,
    field: UserMilestoneField,
  ): Promise<boolean> {
    const path = `$.${field}`
    const at = new Date().toISOString()
    const result = await this.userRepository
      .createQueryBuilder()
      .update(UserEntity)
      .set({
        milestones: () =>
          `JSON_SET(COALESCE(milestones, JSON_OBJECT()), '${path}', CAST(:milestoneAt AS JSON))`,
      })
      .where('_id = :id', { id: userId.toString() })
      .andWhere(`JSON_CONTAINS_PATH(milestones, 'one', '${path}') = 0`)
      .setParameter('milestoneAt', JSON.stringify(at))
      .execute()
    return result.affected === 1
  }

  /** Marks the account verified only while it still holds `email`. */
  async markEmailVerified(userId: UserId, email: string): Promise<boolean> {
    const result = await this.userRepository
      .createQueryBuilder()
      .update(UserEntity)
      .set({ emailVerifiedAt: new Date() })
      .where('_id = :id AND email = :email', {
        id: userId.toString(),
        email,
      })
      .andWhere('emailVerifiedAt IS NULL')
      .execute()
    return result.affected === 1
  }

  touchClient(user: UserEntity, userAgent?: string): void {
    const client = describeClient(userAgent)
    if (client) {
      user.client = { ...(user.client ?? {}), last: client }
    }
  }

  async updateProfile(
    input: { name: string; phone: string },
    user: UserEntity,
  ) {
    const userToUpdate = await this.findOne({ _id: user._id })
    if (!userToUpdate) {
      throw new HttpException({ error: 'User not found' }, HttpStatus.NOT_FOUND)
    }

    if (input.name) {
      userToUpdate.name = input.name
    }
    if (input.phone) {
      userToUpdate.phone = input.phone
    }

    return this.save(userToUpdate)
  }

  async updateOnboarding(input: UpdateOnboardingDTO, user: UserEntity) {
    const u = await this.findOne({ _id: user._id })
    if (!u) {
      throw new HttpException({ error: 'User not found' }, HttpStatus.NOT_FOUND)
    }

    if (!u.onboarding) {
      u.onboarding = {
        currentStepId: 'verify_email',
        skippedStepIds: [],
      }
    }
    if (!u.onboarding.skippedStepIds) {
      u.onboarding.skippedStepIds = []
    }

    if (input.skipStepId) {
      if (
        !ONBOARDING_OPTIONAL_STEP_IDS.includes(
          input.skipStepId as (typeof ONBOARDING_OPTIONAL_STEP_IDS)[number],
        )
      ) {
        throw new HttpException(
          { error: 'Step is not optional' },
          HttpStatus.BAD_REQUEST,
        )
      }
      if (!u.onboarding.skippedStepIds.includes(input.skipStepId)) {
        u.onboarding.skippedStepIds.push(input.skipStepId)
      }
      const idx = ONBOARDING_STEP_ORDER.indexOf(
        input.skipStepId as (typeof ONBOARDING_STEP_ORDER)[number],
      )
      if (idx >= 0 && idx < ONBOARDING_STEP_ORDER.length - 1) {
        u.onboarding.currentStepId = ONBOARDING_STEP_ORDER[idx + 1]
      }
    }

    if (input.currentStepId) {
      u.onboarding.currentStepId = input.currentStepId
    }

    if (input.complete === true && !u.onboarding.completedAt) {
      u.onboarding.completedAt = new Date()
    }

    return this.save(u)
  }
}
