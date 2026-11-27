import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm'

const idColumn = {
  name: 'id',
  type: 'char' as const,
  length: 24,
  collation: 'ascii_bin',
}

@Entity('plans')
@Index('UQ_plans_name', ['name'], { unique: true })
@Index('UQ_plans_polar_product_id', ['polarProductId'], { unique: true })
@Index('UQ_plans_polar_monthly_product_id', ['polarMonthlyProductId'], { unique: true })
@Index('UQ_plans_polar_yearly_product_id', ['polarYearlyProductId'], { unique: true })
export class PlanEntity {
  @PrimaryColumn(idColumn)
  _id: string

  @Column({ type: 'varchar', length: 100 })
  name: string

  @Column({ type: 'int' })
  dailyLimit: number

  @Column({ type: 'int' })
  monthlyLimit: number

  @Column({ type: 'int' })
  bulkSendLimit: number

  @Column({ type: 'int', default: -1 })
  deviceLimit: number

  @Column({ type: 'int', nullable: true })
  webhookLimit?: number

  @Column({ type: 'int' })
  monthlyPrice: number

  @Column({ type: 'int', nullable: true })
  yearlyPrice?: number

  @Column({ type: 'varchar', length: 255, nullable: true })
  polarProductId?: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  polarMonthlyProductId?: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  polarYearlyProductId?: string

  @Column({ type: 'boolean', default: true })
  isActive: boolean

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}

@Entity('subscriptions')
@Index('IDX_subscriptions_user_active', ['user', 'isActive'])
@Index('UQ_subscriptions_polar_plan', ['polarSubscriptionId', 'plan'])
@Index('IDX_subscriptions_end_date', ['subscriptionEndDate'])
@Index('IDX_subscriptions_polar_id', ['polarSubscriptionId'])
export class SubscriptionEntity {
  @PrimaryColumn(idColumn)
  _id: string

  @Column({ name: 'user_id', type: 'char', length: 24, collation: 'ascii_bin' })
  user: string

  @Column({ name: 'plan_id', type: 'char', length: 24, collation: 'ascii_bin' })
  plan: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  polarSubscriptionId?: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  polarCustomerId?: string

  @Column({ type: 'boolean', nullable: true })
  cancelAtPeriodEnd?: boolean

  @Column({ type: 'varchar', length: 32, nullable: true })
  recurringInterval?: string

  @Column({ type: 'datetime', precision: 3, nullable: true })
  subscriptionStartDate?: Date

  @Column({ type: 'int', nullable: true })
  amount?: number

  @Column({ type: 'varchar', length: 8, nullable: true })
  currency?: string

  @Column({ type: 'datetime', precision: 3, nullable: true })
  subscriptionEndDate?: Date

  @Column({ type: 'datetime', precision: 3, nullable: true })
  currentPeriodStart?: Date

  @Column({ type: 'datetime', precision: 3, nullable: true })
  currentPeriodEnd?: Date

  @Column({ type: 'varchar', length: 32, nullable: true })
  status?: string

  @Column({ type: 'boolean', default: true })
  isActive: boolean

  @Column({ type: 'int', nullable: true })
  customDailyLimit?: number

  @Column({ type: 'int', nullable: true })
  customMonthlyLimit?: number

  @Column({ type: 'int', nullable: true })
  customBulkSendLimit?: number

  @Column({ type: 'int', nullable: true })
  customDeviceLimit?: number

  @Column({ type: 'int', nullable: true })
  customWebhookLimit?: number

  @Column({ type: 'datetime', precision: 3, nullable: true })
  pastDueAt?: Date

  @Column({ type: 'datetime', precision: 3, nullable: true })
  statusEventAt?: Date

  @Column({ type: 'varchar', length: 32, nullable: true })
  churnCause?: 'customer' | 'payment_failed'

  @Column({ type: 'varchar', length: 255, nullable: true })
  polarProductId?: string

  @Column({ type: 'datetime', precision: 3, nullable: true })
  polarEventAt?: Date

  @Column({ type: 'datetime', precision: 3, nullable: true })
  polarEndedAt?: Date

  @Column({ type: 'varchar', length: 255, nullable: true })
  discountId?: string | null

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}

@Entity('checkout_sessions')
@Index('UQ_checkout_sessions_user', ['user'], { unique: true })
@Index('UQ_checkout_sessions_provider_id', ['checkoutSessionId'], { unique: true })
export class CheckoutSessionEntity {
  @PrimaryColumn(idColumn)
  _id: string

  @Column({ name: 'user_id', type: 'char', length: 24, collation: 'ascii_bin' })
  user: string

  @Column({ type: 'varchar', length: 255 })
  checkoutSessionId: string

  @Column({ type: 'text' })
  checkoutUrl: string

  @Column({ type: 'varchar', length: 100, nullable: true })
  planName?: string

  @Column({ type: 'varchar', length: 16, nullable: true })
  billingInterval?: string

  @Column({ type: 'datetime', precision: 3 })
  expiresAt: Date

  @Column({ type: 'json' })
  payload: any

  @Column({ type: 'boolean', default: false })
  isCompleted: boolean

  @Column({ type: 'boolean', default: false })
  isAbandoned: boolean

  @Column({ type: 'datetime', precision: 3, nullable: true })
  completedAt?: Date

  @Column({ type: 'datetime', precision: 3, nullable: true })
  sessionStartedAt?: Date

  @Column({ type: 'varchar', length: 255, nullable: true })
  discountId?: string | null

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}

@Entity('checkout_attempts')
@Index('IDX_checkout_attempts_user_created_at', ['user', 'createdAt'])
@Index('IDX_checkout_attempts_session_id', ['checkoutSessionId'])
export class CheckoutAttemptEntity {
  @PrimaryColumn(idColumn)
  _id: string

  @Column({ name: 'user_id', type: 'char', length: 24, collation: 'ascii_bin' })
  user: string

  @Column({ type: 'varchar', length: 16 })
  kind: 'checkout' | 'plan_change'

  @Column({ type: 'varchar', length: 100, nullable: true })
  planName?: string

  @Column({ type: 'varchar', length: 16, nullable: true })
  billingInterval?: 'monthly' | 'yearly'

  @Column({ type: 'varchar', length: 255, nullable: true })
  from?: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  ref?: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  priorFrom?: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  priorRef?: string

  @Column({ type: 'boolean', nullable: true })
  fromCookie?: boolean

  @Column({ type: 'varchar', length: 255, nullable: true })
  checkoutSessionId?: string

  @Column({ type: 'boolean', nullable: true })
  reusedCheckout?: boolean

  @Column({ type: 'varchar', length: 255, nullable: true })
  discountId?: string | null

  @Column({ type: 'datetime', precision: 3, nullable: true })
  completedAt?: Date

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date
}

@Entity('billing_notifications')
@Index('UQ_billing_notifications_user_type', ['user', 'type'], { unique: true })
@Index('IDX_billing_notifications_user_created_at', ['user', 'createdAt'])
export class BillingNotificationEntity {
  @PrimaryColumn(idColumn)
  _id: string

  @Column({ name: 'user_id', type: 'char', length: 24, collation: 'ascii_bin' })
  user: string

  @Column({ type: 'varchar', length: 64 })
  type: string

  @Column({ type: 'varchar', length: 255 })
  title: string

  @Column({ type: 'text' })
  message: string

  @Column({ type: 'json' })
  meta: Record<string, any>

  @Column({ type: 'datetime', precision: 3, nullable: true })
  readAt?: Date

  @Column({ type: 'boolean', default: false })
  isDismissed: boolean

  @Column({ type: 'int', default: 0 })
  sentEmailCount: number

  @Column({ type: 'datetime', precision: 3, nullable: true })
  lastEmailSentAt?: Date

  @Column({ type: 'varchar', length: 64, nullable: true })
  lastEmailKey?: string

  @Column({ type: 'datetime', precision: 3, nullable: true })
  lastEmailAttemptAt?: Date

  @Column({ type: 'varchar', length: 16, nullable: true })
  lastEmailResult?: 'sent' | 'skipped' | 'failed'

  @Column({ type: 'json', nullable: true })
  hitDays?: string[]

  @Column({ type: 'datetime', precision: 3, nullable: true })
  lastHitAt?: Date

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}

@Entity('billing_settings')
export class BillingSettingEntity {
  @PrimaryColumn({ type: 'varchar', length: 100 })
  key: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  checkoutDiscountId?: string | null

  @Column({ type: 'datetime', precision: 3, nullable: true })
  checkoutDiscountActiveFrom?: Date | null

  @Column({ type: 'datetime', precision: 3, nullable: true })
  updatedAt?: Date

  @Column({ type: 'varchar', length: 255, nullable: true })
  updatedBy?: string
}

@Entity('polar_webhook_payloads')
@Index('IDX_polar_webhook_payload_subscription_created_at', ['polarSubscriptionId', 'createdAt'])
export class PolarWebhookPayloadEntity {
  @PrimaryColumn(idColumn)
  _id: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  userId?: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  eventType?: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  name?: string

  @Column({ type: 'varchar', length: 320, nullable: true })
  email?: string

  @Column({ type: 'json' })
  payload: Record<string, any>

  @Column({ type: 'varchar', length: 255, nullable: true })
  productId?: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  productName?: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  polarSubscriptionId?: string

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date
}
