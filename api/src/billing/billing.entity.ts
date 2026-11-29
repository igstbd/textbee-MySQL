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

// The MySQL schema uses snake_case column names, so every column that is not
// already a single lowercase word must map its property name explicitly.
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

  @Column({ name: 'daily_limit', type: 'int' })
  dailyLimit: number

  @Column({ name: 'monthly_limit', type: 'int' })
  monthlyLimit: number

  @Column({ name: 'bulk_send_limit', type: 'int' })
  bulkSendLimit: number

  @Column({ name: 'device_limit', type: 'int', default: -1 })
  deviceLimit: number

  @Column({ name: 'webhook_limit', type: 'int', nullable: true })
  webhookLimit?: number

  @Column({ name: 'monthly_price', type: 'int' })
  monthlyPrice: number

  @Column({ name: 'yearly_price', type: 'int', nullable: true })
  yearlyPrice?: number

  @Column({
    name: 'polar_product_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  polarProductId?: string

  @Column({
    name: 'polar_monthly_product_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  polarMonthlyProductId?: string

  @Column({
    name: 'polar_yearly_product_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  polarYearlyProductId?: string

  @Column({ name: 'is_active', type: 'boolean', default: true })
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

  @Column({
    name: 'polar_subscription_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  polarSubscriptionId?: string

  @Column({
    name: 'polar_customer_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  polarCustomerId?: string

  @Column({ name: 'cancel_at_period_end', type: 'boolean', nullable: true })
  cancelAtPeriodEnd?: boolean

  @Column({ name: 'recurring_interval', type: 'varchar', length: 32, nullable: true })
  recurringInterval?: string

  @Column({
    name: 'subscription_start_date',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  subscriptionStartDate?: Date

  @Column({ type: 'int', nullable: true })
  amount?: number

  @Column({ type: 'varchar', length: 8, nullable: true })
  currency?: string

  @Column({
    name: 'subscription_end_date',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  subscriptionEndDate?: Date

  @Column({
    name: 'current_period_start',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  currentPeriodStart?: Date

  @Column({
    name: 'current_period_end',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  currentPeriodEnd?: Date

  @Column({ type: 'varchar', length: 32, nullable: true })
  status?: string

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean

  @Column({ name: 'custom_daily_limit', type: 'int', nullable: true })
  customDailyLimit?: number

  @Column({ name: 'custom_monthly_limit', type: 'int', nullable: true })
  customMonthlyLimit?: number

  @Column({ name: 'custom_bulk_send_limit', type: 'int', nullable: true })
  customBulkSendLimit?: number

  @Column({ name: 'custom_device_limit', type: 'int', nullable: true })
  customDeviceLimit?: number

  @Column({ name: 'custom_webhook_limit', type: 'int', nullable: true })
  customWebhookLimit?: number

  @Column({ name: 'past_due_at', type: 'datetime', precision: 3, nullable: true })
  pastDueAt?: Date

  @Column({
    name: 'status_event_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  statusEventAt?: Date

  @Column({ name: 'churn_cause', type: 'varchar', length: 32, nullable: true })
  churnCause?: 'customer' | 'payment_failed'

  @Column({
    name: 'polar_product_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  polarProductId?: string

  @Column({
    name: 'polar_event_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  polarEventAt?: Date

  @Column({
    name: 'polar_ended_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  polarEndedAt?: Date

  @Column({ name: 'discount_id', type: 'varchar', length: 255, nullable: true })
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

  @Column({ name: 'checkout_session_id', type: 'varchar', length: 255 })
  checkoutSessionId: string

  @Column({ name: 'checkout_url', type: 'text' })
  checkoutUrl: string

  @Column({ name: 'plan_name', type: 'varchar', length: 100, nullable: true })
  planName?: string

  @Column({
    name: 'billing_interval',
    type: 'varchar',
    length: 16,
    nullable: true,
  })
  billingInterval?: string

  @Column({ name: 'expires_at', type: 'datetime', precision: 3 })
  expiresAt: Date

  @Column({ type: 'json' })
  payload: any

  @Column({ name: 'is_completed', type: 'boolean', default: false })
  isCompleted: boolean

  @Column({ name: 'is_abandoned', type: 'boolean', default: false })
  isAbandoned: boolean

  @Column({
    name: 'completed_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  completedAt?: Date

  @Column({
    name: 'session_started_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  sessionStartedAt?: Date

  @Column({ name: 'discount_id', type: 'varchar', length: 255, nullable: true })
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

  @Column({ name: 'plan_name', type: 'varchar', length: 100, nullable: true })
  planName?: string

  @Column({
    name: 'billing_interval',
    type: 'varchar',
    length: 16,
    nullable: true,
  })
  billingInterval?: 'monthly' | 'yearly'

  @Column({ type: 'varchar', length: 255, nullable: true })
  from?: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  ref?: string

  @Column({ name: 'prior_from', type: 'varchar', length: 255, nullable: true })
  priorFrom?: string

  @Column({ name: 'prior_ref', type: 'varchar', length: 255, nullable: true })
  priorRef?: string

  @Column({ name: 'from_cookie', type: 'boolean', nullable: true })
  fromCookie?: boolean

  @Column({
    name: 'checkout_session_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  checkoutSessionId?: string

  @Column({ name: 'reused_checkout', type: 'boolean', nullable: true })
  reusedCheckout?: boolean

  @Column({ name: 'discount_id', type: 'varchar', length: 255, nullable: true })
  discountId?: string | null

  @Column({
    name: 'completed_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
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

  @Column({ name: 'read_at', type: 'datetime', precision: 3, nullable: true })
  readAt?: Date

  @Column({ name: 'is_dismissed', type: 'boolean', default: false })
  isDismissed: boolean

  @Column({ name: 'sent_email_count', type: 'int', default: 0 })
  sentEmailCount: number

  @Column({
    name: 'last_email_sent_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  lastEmailSentAt?: Date

  @Column({ name: 'last_email_key', type: 'varchar', length: 64, nullable: true })
  lastEmailKey?: string

  @Column({
    name: 'last_email_attempt_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  lastEmailAttemptAt?: Date

  @Column({
    name: 'last_email_result',
    type: 'varchar',
    length: 16,
    nullable: true,
  })
  lastEmailResult?: 'sent' | 'skipped' | 'failed'

  @Column({ name: 'hit_days', type: 'json', nullable: true })
  hitDays?: string[]

  @Column({ name: 'last_hit_at', type: 'datetime', precision: 3, nullable: true })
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

  @Column({
    name: 'checkout_discount_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  checkoutDiscountId?: string | null

  @Column({
    name: 'checkout_discount_active_from',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  checkoutDiscountActiveFrom?: Date | null

  @Column({ name: 'updated_at', type: 'datetime', precision: 3, nullable: true })
  updatedAt?: Date

  @Column({ name: 'updated_by', type: 'varchar', length: 255, nullable: true })
  updatedBy?: string
}

@Entity('polar_webhook_payloads')
@Index('IDX_polar_webhook_payload_subscription_created_at', ['polarSubscriptionId', 'createdAt'])
export class PolarWebhookPayloadEntity {
  @PrimaryColumn(idColumn)
  _id: string

  @Column({ name: 'user_id', type: 'varchar', length: 255, nullable: true })
  userId?: string

  @Column({ name: 'event_type', type: 'varchar', length: 255, nullable: true })
  eventType?: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  name?: string

  @Column({ type: 'varchar', length: 320, nullable: true })
  email?: string

  @Column({ type: 'json' })
  payload: Record<string, any>

  @Column({ name: 'product_id', type: 'varchar', length: 255, nullable: true })
  productId?: string

  @Column({ name: 'product_name', type: 'varchar', length: 255, nullable: true })
  productName?: string

  @Column({
    name: 'polar_subscription_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  polarSubscriptionId?: string

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date
}
