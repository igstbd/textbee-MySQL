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
@Entity('webhook_subscriptions')
@Index('IDX_webhook_subscriptions_user_active', ['user', 'isActive'])
@Index('IDX_webhook_subscriptions_user_deleted_at', ['user', 'deletedAt'])
export class WebhookSubscriptionEntity {
  @PrimaryColumn(idColumn)
  _id: string

  @Column({ name: 'user_id', type: 'char', length: 24, collation: 'ascii_bin' })
  user: string

  @Column({ type: 'varchar', length: 64, nullable: true })
  name?: string

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean

  @Column({ type: 'json' })
  events: string[]

  @Column({ name: 'delivery_url', type: 'text' })
  deliveryUrl: string

  @Column({ name: 'signing_secret', type: 'text' })
  signingSecret: string

  @Column({ name: 'successful_delivery_count', type: 'int', default: 0 })
  successfulDeliveryCount: number

  @Column({ name: 'delivery_failure_count', type: 'int', default: 0 })
  deliveryFailureCount: number

  @Column({ name: 'delivery_attempt_count', type: 'int', default: 0 })
  deliveryAttemptCount: number

  @Column({
    name: 'last_delivery_attempt_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  lastDeliveryAttemptAt?: Date

  @Column({
    name: 'last_delivery_success_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  lastDeliverySuccessAt?: Date

  @Column({
    name: 'last_delivery_failure_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  lastDeliveryFailureAt?: Date

  @Column({
    name: 'last_enabled_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  lastEnabledAt?: Date

  @Column({ type: 'json' })
  notes: { at: Date; text: string }[]

  @Column({ name: 'deleted_at', type: 'datetime', precision: 3, nullable: true })
  deletedAt?: Date

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}

@Entity('webhook_notifications')
@Index('IDX_webhook_notifications_sms_event_subscription', ['sms', 'event', 'webhookSubscription'])
@Index('IDX_webhook_notifications_subscription_created', ['webhookSubscription', 'createdAt', '_id'])
@Index('IDX_webhook_notifications_due', ['nextDeliveryAttemptAt', 'deliveredAt', 'deliveryAttemptAbortedAt'])
export class WebhookNotificationEntity {
  @PrimaryColumn(idColumn)
  _id: string

  @Column({
    name: 'webhook_subscription_id',
    type: 'char',
    length: 24,
    collation: 'ascii_bin',
  })
  webhookSubscription: string

  @Column({ type: 'varchar', length: 64 })
  event: string

  @Column({ type: 'json' })
  payload: Record<string, any>

  @Column({
    name: 'sms_id',
    type: 'char',
    length: 24,
    collation: 'ascii_bin',
    nullable: true,
  })
  sms?: string

  @Column({ name: 'delivered_at', type: 'datetime', precision: 3, nullable: true })
  deliveredAt?: Date

  @Column({
    name: 'last_delivery_attempt_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  lastDeliveryAttemptAt?: Date

  @Column({
    name: 'next_delivery_attempt_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  nextDeliveryAttemptAt?: Date

  @Column({ name: 'delivery_attempt_count', type: 'int', default: 0 })
  deliveryAttemptCount: number

  @Column({
    name: 'delivery_attempt_aborted_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  deliveryAttemptAbortedAt?: Date

  @Column({
    name: 'idempotency_key',
    type: 'varchar',
    length: 64,
    nullable: true,
  })
  idempotencyKey?: string

  @Column({ name: 'error_type', type: 'varchar', length: 32, nullable: true })
  errorType?: string

  @Column({ name: 'http_status_code', type: 'int', nullable: true })
  httpStatusCode?: number

  @Column({
    name: 'response_body',
    type: 'varchar',
    length: 1000,
    nullable: true,
  })
  responseBody?: string

  @Column({ name: 'delivery_url', type: 'text', nullable: true })
  deliveryUrl?: string

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}
