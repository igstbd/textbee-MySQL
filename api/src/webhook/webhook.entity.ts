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

  @Column({ type: 'boolean', default: true })
  isActive: boolean

  @Column({ type: 'json' })
  events: string[]

  @Column({ type: 'text' })
  deliveryUrl: string

  @Column({ type: 'text' })
  signingSecret: string

  @Column({ type: 'int', default: 0 })
  successfulDeliveryCount: number

  @Column({ type: 'int', default: 0 })
  deliveryFailureCount: number

  @Column({ type: 'int', default: 0 })
  deliveryAttemptCount: number

  @Column({ type: 'datetime', precision: 3, nullable: true })
  lastDeliveryAttemptAt?: Date

  @Column({ type: 'datetime', precision: 3, nullable: true })
  lastDeliverySuccessAt?: Date

  @Column({ type: 'datetime', precision: 3, nullable: true })
  lastDeliveryFailureAt?: Date

  @Column({ type: 'datetime', precision: 3, nullable: true })
  lastEnabledAt?: Date

  @Column({ type: 'json' })
  notes: { at: Date; text: string }[]

  @Column({ type: 'datetime', precision: 3, nullable: true })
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

  @Column({ type: 'datetime', precision: 3, nullable: true })
  deliveredAt?: Date

  @Column({ type: 'datetime', precision: 3, nullable: true })
  lastDeliveryAttemptAt?: Date

  @Column({ type: 'datetime', precision: 3, nullable: true })
  nextDeliveryAttemptAt?: Date

  @Column({ type: 'int', default: 0 })
  deliveryAttemptCount: number

  @Column({ type: 'datetime', precision: 3, nullable: true })
  deliveryAttemptAbortedAt?: Date

  @Column({ type: 'varchar', length: 64, nullable: true })
  idempotencyKey?: string

  @Column({ type: 'varchar', length: 32, nullable: true })
  errorType?: string

  @Column({ type: 'int', nullable: true })
  httpStatusCode?: number

  @Column({ type: 'varchar', length: 1000, nullable: true })
  responseBody?: string

  @Column({ type: 'text', nullable: true })
  deliveryUrl?: string

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}
