import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, In, Repository } from 'typeorm'
import * as bcrypt from 'bcryptjs'
import {
  PlanEntity,
  SubscriptionEntity,
} from '../billing/billing.entity'
import { createDatabaseId, isDatabaseId } from '../database/id'
import { UserEntity } from '../database/entities/user.entity'
import { UsersService } from '../users/users.service'
import { AuthService } from '../auth/auth.service'
import { CreatePlanDTO, CreateUserDTO, UpdatePlanDTO } from './admin.dto'

const USER_EMAIL_EXISTS_MESSAGE = 'A user with this email already exists'

@Injectable()
export class AdminService {
  constructor(
    @InjectRepository(PlanEntity)
    private readonly planRepository: Repository<PlanEntity>,
    @InjectRepository(SubscriptionEntity)
    private readonly subscriptionRepository: Repository<SubscriptionEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    private readonly usersService: UsersService,
    private readonly authService: AuthService,
    private readonly dataSource: DataSource,
  ) {}

  async listPlans(): Promise<PlanEntity[]> {
    return this.planRepository.find({
      order: { monthlyPrice: 'ASC', name: 'ASC' },
    })
  }

  async createPlan(input: CreatePlanDTO): Promise<PlanEntity> {
    const plan = this.planRepository.create({
      _id: createDatabaseId(),
      name: this.planName(input.name),
      dailyLimit: this.integer(input.dailyLimit, 0),
      monthlyLimit: this.integer(input.monthlyLimit, 0),
      bulkSendLimit: this.integer(input.bulkSendLimit, 0),
      deviceLimit: this.integer(input.deviceLimit, -1),
      webhookLimit: this.optionalInteger(input.webhookLimit),
      monthlyPrice: this.integer(input.monthlyPrice, 0),
      yearlyPrice: this.optionalInteger(input.yearlyPrice),
      polarProductId: this.optionalText(input.polarProductId),
      polarMonthlyProductId: this.optionalText(input.polarMonthlyProductId),
      polarYearlyProductId: this.optionalText(input.polarYearlyProductId),
      isActive: input.isActive ?? true,
    })
    return this.savePlan(plan)
  }

  async updatePlan(id: string, input: UpdatePlanDTO): Promise<PlanEntity> {
    const plan = await this.planRepository.findOneBy({ _id: id })
    if (!plan) throw new NotFoundException({ error: 'Plan not found' })

    if (input.name !== undefined) plan.name = this.planName(input.name)
    if (input.dailyLimit !== undefined) {
      plan.dailyLimit = this.integer(input.dailyLimit, plan.dailyLimit)
    }
    if (input.monthlyLimit !== undefined) {
      plan.monthlyLimit = this.integer(input.monthlyLimit, plan.monthlyLimit)
    }
    if (input.bulkSendLimit !== undefined) {
      plan.bulkSendLimit = this.integer(input.bulkSendLimit, plan.bulkSendLimit)
    }
    if (input.deviceLimit !== undefined) {
      plan.deviceLimit = this.integer(input.deviceLimit, plan.deviceLimit)
    }
    if (input.webhookLimit !== undefined) {
      plan.webhookLimit = this.optionalInteger(input.webhookLimit)
    }
    if (input.monthlyPrice !== undefined) {
      plan.monthlyPrice = this.integer(input.monthlyPrice, plan.monthlyPrice)
    }
    if (input.yearlyPrice !== undefined) {
      plan.yearlyPrice = this.optionalInteger(input.yearlyPrice)
    }
    if (input.polarProductId !== undefined) {
      plan.polarProductId = this.optionalText(input.polarProductId)
    }
    if (input.polarMonthlyProductId !== undefined) {
      plan.polarMonthlyProductId = this.optionalText(input.polarMonthlyProductId)
    }
    if (input.polarYearlyProductId !== undefined) {
      plan.polarYearlyProductId = this.optionalText(input.polarYearlyProductId)
    }
    if (input.isActive !== undefined) plan.isActive = input.isActive

    return this.savePlan(plan)
  }

  async deletePlan(id: string): Promise<{ success: true }> {
    const plan = await this.planRepository.findOneBy({ _id: id })
    if (!plan) throw new NotFoundException({ error: 'Plan not found' })
    if (plan.name === 'free') {
      throw new BadRequestException({
        error: 'The free plan cannot be deleted',
      })
    }

    const subscriptions = await this.subscriptionRepository.count({
      where: { plan: id },
    })
    if (subscriptions > 0) {
      throw new BadRequestException({
        error: `This plan is used by ${subscriptions} subscription(s). Deactivate it instead.`,
      })
    }

    await this.planRepository.delete(id)
    return { success: true }
  }

  async listUsers(search?: string) {
    const query = this.userRepository.createQueryBuilder('user')
    const term = search?.trim()
    if (term) {
      query.where('(user.email LIKE :term OR user.name LIKE :term)', {
        term: `%${term}%`,
      })
    }
    const users = await query
      .orderBy('user.createdAt', 'DESC')
      .take(200)
      .getMany()

    const userIds = users.map((user) => user._id)
    const [subscriptions, plans] = await Promise.all([
      userIds.length
        ? this.subscriptionRepository.find({
            where: { user: In(userIds), isActive: true },
          })
        : Promise.resolve([]),
      this.planRepository.find(),
    ])
    const planById = new Map(plans.map((plan) => [plan._id, plan]))
    const subscriptionByUser = new Map(
      subscriptions.map((subscription) => [subscription.user, subscription]),
    )

    return users.map((user) => {
      const subscription = subscriptionByUser.get(user._id)
      return {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
        subscription: subscription
          ? {
              _id: subscription._id,
              planId: subscription.plan,
              planName: planById.get(subscription.plan)?.name ?? 'unknown',
              status: subscription.status ?? 'active',
              isActive: subscription.isActive,
            }
          : null,
      }
    })
  }

  async createUser(input: CreateUserDTO) {
    const name = String(input.name ?? '').trim()
    if (!name) throw new BadRequestException({ error: 'Name is required' })
    if (name.length > 100) {
      throw new BadRequestException({ error: 'Name is too long' })
    }

    const email = String(input.email ?? '').trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      throw new BadRequestException({ error: 'Invalid email' })
    }

    const password = String(input.password ?? '')
    if (password.length < 6 || password.length > 128) {
      throw new BadRequestException({
        error: 'Password must be between 6 and 128 characters',
      })
    }

    const role = String(input.role ?? 'REGULAR').trim().toUpperCase()
    if (role !== 'ADMIN' && role !== 'REGULAR') {
      throw new BadRequestException({ error: 'Role must be ADMIN or REGULAR' })
    }

    const existing = await this.usersService.findOne({ email })
    if (existing) {
      throw new ConflictException({ error: USER_EMAIL_EXISTS_MESSAGE })
    }

    const phone = input.phone == null ? undefined : String(input.phone).trim()

    let user: UserEntity
    try {
      user = await this.usersService.create({
        name,
        email,
        password: await bcrypt.hash(password, 10),
        phone: phone || undefined,
        emailVerifiedAt:
          input.emailVerified === false ? undefined : new Date(),
      })
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY' || error?.code === 1062) {
        throw new ConflictException({ error: USER_EMAIL_EXISTS_MESSAGE })
      }
      throw error
    }

    if (role !== 'REGULAR') {
      user.role = role
      await this.usersService.save(user)
    }

    if (input.planId) {
      await this.setUserPlan(user._id, input.planId)
    }

    const [entry] = await this.listUsersByIds([user._id])
    return entry
  }

  async createApiKeyForUser(userId: string, name?: string) {
    if (!isDatabaseId(userId)) {
      throw new BadRequestException({ error: 'Invalid user id' })
    }

    const user = await this.userRepository.findOneBy({ _id: userId })
    if (!user) throw new NotFoundException({ error: 'User not found' })

    const { apiKey, message } = await this.authService.generateApiKey(
      user,
      name,
    )

    return {
      data: apiKey,
      message,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
      },
    }
  }

  async setUserPlan(userId: string, planId: string | null) {
    const user = await this.userRepository.findOneBy({ _id: userId })
    if (!user) throw new NotFoundException({ error: 'User not found' })

    let plan: PlanEntity | null = null
    if (planId) {
      plan = await this.planRepository.findOneBy({ _id: planId })
      if (!plan) throw new NotFoundException({ error: 'Plan not found' })
    }

    const now = new Date()
    await this.dataSource.transaction(async (manager) => {
      const subscriptions = manager.getRepository(SubscriptionEntity)
      await subscriptions.update(
        { user: userId, isActive: true },
        {
          isActive: false,
          status: planId ? 'replaced' : 'canceled',
          subscriptionEndDate: now,
        },
      )

      if (planId) {
        await subscriptions.save(
          subscriptions.create({
            _id: createDatabaseId(),
            user: userId,
            plan: planId,
            isActive: true,
            status: 'active',
            subscriptionStartDate: now,
            currentPeriodStart: now,
            amount: plan?.monthlyPrice ?? 0,
            currency: 'usd',
            recurringInterval: 'month',
          }),
        )
      }
    })

    const [entry] = await this.listUsersByIds([userId])
    return entry
  }

  private async listUsersByIds(ids: string[]) {
    const users = await this.userRepository.findBy({ _id: In(ids) })
    const plans = await this.planRepository.find()
    const planById = new Map(plans.map((plan) => [plan._id, plan]))
    const subscriptions = await this.subscriptionRepository.find({
      where: { user: In(ids), isActive: true },
    })
    const subscriptionByUser = new Map(
      subscriptions.map((subscription) => [subscription.user, subscription]),
    )
    return users.map((user) => {
      const subscription = subscriptionByUser.get(user._id)
      return {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
        subscription: subscription
          ? {
              _id: subscription._id,
              planId: subscription.plan,
              planName: planById.get(subscription.plan)?.name ?? 'unknown',
              status: subscription.status ?? 'active',
              isActive: subscription.isActive,
            }
          : null,
      }
    })
  }

  private async savePlan(plan: PlanEntity): Promise<PlanEntity> {
    try {
      return await this.planRepository.save(plan)
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY' || error?.code === 1062) {
        throw new ConflictException({
          error: 'A plan with this name or Polar product id already exists',
        })
      }
      throw error
    }
  }

  private planName(value: unknown): string {
    const name = String(value ?? '').trim().toLowerCase()
    if (!name) throw new BadRequestException({ error: 'Plan name is required' })
    if (name.length > 100) {
      throw new BadRequestException({ error: 'Plan name is too long' })
    }
    return name
  }

  private integer(value: unknown, fallback: number): number {
    const number = Number(value)
    return Number.isFinite(number) ? Math.trunc(number) : fallback
  }

  private optionalInteger(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null
    const number = Number(value)
    return Number.isFinite(number) ? Math.trunc(number) : null
  }

  private optionalText(value: unknown): string | null {
    if (value === null || value === undefined) return null
    const text = String(value).trim()
    return text || null
  }
}
