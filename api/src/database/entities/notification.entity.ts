import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm'

@Entity('dashboard_notifications')
@Index('IDX_dashboard_notifications_status_priority_created', [
  'status',
  'priority',
  'createdAt',
])
export class DashboardNotificationEntity {
  @PrimaryColumn({ type: 'char', length: 24, collation: 'ascii_bin' })
  id: string

  @Column({ type: 'varchar', length: 120, unique: true })
  key: string

  @Column({ type: 'varchar', length: 16, default: 'campaign' })
  kind: string

  @Column({ type: 'varchar', length: 16, default: 'tile' })
  placement: string

  @Column({ type: 'varchar', length: 16, default: 'info' })
  tone: string

  @Column({ type: 'varchar', length: 80, default: 'standard' })
  renderer: string

  @Column({ type: 'json' })
  variants: Array<Record<string, any>>

  @Column({ type: 'json', nullable: true })
  audience?: Record<string, any> | null

  @Column({ type: 'json', nullable: true })
  schedule?: Record<string, any> | null

  @Column({ type: 'int', default: 0 })
  priority: number

  @Column({ type: 'float', default: 1 })
  weight: number

  @Column({ type: 'varchar', length: 120, nullable: true })
  group?: string | null

  @Column({ type: 'json' })
  dismiss: Record<string, any>

  @Column({ type: 'json' })
  frequency: Record<string, any>

  @Column({ type: 'varchar', length: 16, default: 'draft' })
  status: string

  @Column({ type: 'json' })
  stats: Record<string, any>

  @Column({ type: 'json' })
  source: Record<string, any>

  @Column({ name: 'audience_schema_version', type: 'int', default: 1 })
  audienceSchemaVersion: number

  @Column({ type: 'text', nullable: true })
  notes?: string

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}

@Entity('dashboard_notification_settings')
export class NotificationSettingsEntity {
  @PrimaryColumn({ type: 'varchar', length: 32, default: 'default' })
  scope: string

  @Column({ name: 'engine_enabled', type: 'boolean', default: false })
  engineEnabled: boolean

  @Column({ name: 'engine_enabled_for_user_ids', type: 'json' })
  engineEnabledForUserIds: string[]

  @Column({ name: 'global_enabled', type: 'boolean', default: true })
  globalEnabled: boolean

  @Column({ name: 'max_tiles_at_once', type: 'int', default: 2 })
  maxTilesAtOnce: number

  @Column({ name: 'max_modals_per_load', type: 'int', default: 1 })
  maxModalsPerLoad: number

  @Column({ name: 'modal_min_interval_hours', type: 'int', default: 24 })
  modalMinIntervalHours: number

  @Column({ name: 'system_bypasses_cap', type: 'boolean', default: true })
  systemBypassesCap: boolean

  @Column({ name: 'latest_app_version_code', type: 'int', default: 20 })
  latestAppVersionCode: number

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}

@Entity('dashboard_notification_states')
@Index(
  'UQ_dashboard_notification_state_user_notification',
  ['user', 'notification'],
  { unique: true },
)
@Index('IDX_dashboard_notification_states_user_last_seen', [
  'user',
  'lastSeenAt',
])
@Index('IDX_dashboard_notification_states_notification_last_seen', [
  'notification',
  'lastSeenAt',
])
export class NotificationStateEntity {
  @PrimaryColumn({ type: 'char', length: 24, collation: 'ascii_bin' })
  id: string

  @Column({ name: 'user_id', type: 'char', length: 24, collation: 'ascii_bin' })
  user: string

  @Column({
    name: 'notification_id',
    type: 'char',
    length: 24,
    collation: 'ascii_bin',
  })
  notification: string

  @Column({ type: 'int', default: 0 })
  impressions: number

  @Column({
    name: 'first_seen_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  firstSeenAt?: Date

  @Column({
    name: 'last_seen_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  lastSeenAt?: Date

  @Column({
    name: 'clicked_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  clickedAt?: Date

  @Column({
    name: 'dismissed_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  dismissedAt?: Date

  @Column({
    name: 'snoozed_until',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  snoozedUntil?: Date

  @Column({
    name: 'last_variant_id',
    type: 'varchar',
    length: 40,
    nullable: true,
  })
  lastVariantId?: string

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}
