import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm'

const idColumn = () => ({
  type: 'char' as const,
  length: 24,
  collation: 'ascii_bin' as const,
})

@Entity('devices')
@Index('IDX_devices_user', ['user'])
export class DeviceEntity {
  @PrimaryColumn({ name: 'id', ...idColumn() })
  _id: string

  @Column({ name: 'user_id', ...idColumn() })
  user: string

  @Column({ type: 'boolean', default: false })
  enabled: boolean
  @Column({ name: 'is_default', type: 'boolean', default: false })
  isDefault: boolean
  @Column({ name: 'fcm_token', type: 'text', nullable: true, select: false })
  fcmToken?: string
  @Column({
    name: 'fcm_token_updated_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
    select: false,
  })
  fcmTokenUpdatedAt?: Date
  @Column({
    name: 'fcm_token_invalidated_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
    select: false,
  })
  fcmTokenInvalidatedAt?: Date
  @Column({
    name: 'fcm_token_invalid_reason',
    type: 'varchar',
    length: 255,
    nullable: true,
    select: false,
  })
  fcmTokenInvalidReason?: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  brand?: string
  @Column({ type: 'varchar', length: 255, nullable: true })
  manufacturer?: string
  @Column({ type: 'varchar', length: 255, nullable: true })
  model?: string
  @Column({ type: 'varchar', length: 255, nullable: true })
  name?: string
  @Column({ type: 'varchar', length: 255, nullable: true, select: false })
  serial?: string
  @Column({ name: 'build_id', type: 'varchar', length: 255, nullable: true })
  buildId?: string
  @Column({ type: 'varchar', length: 100, nullable: true })
  os?: string
  @Column({ name: 'os_version', type: 'varchar', length: 100, nullable: true })
  osVersion?: string
  @Column({ name: 'os_api_level', type: 'int', nullable: true })
  osApiLevel?: number
  @Column({
    name: 'os_version_source',
    type: 'varchar',
    length: 24,
    nullable: true,
  })
  osVersionSource?: string
  @Column({ name: 'os_build_fingerprint', type: 'text', nullable: true })
  osBuildFingerprint?: string
  @Column({
    name: 'app_version_name',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  appVersionName?: string
  @Column({ name: 'app_version_code', type: 'int', nullable: true })
  appVersionCode?: number
  @Column({ name: 'sent_sms_count', type: 'int', default: 0 })
  sentSMSCount: number
  @Column({ name: 'received_sms_count', type: 'int', default: 0 })
  receivedSMSCount: number
  @Column({ name: 'heartbeat_enabled', type: 'boolean', default: true })
  heartbeatEnabled: boolean
  @Column({ name: 'heartbeat_interval_minutes', type: 'int', default: 30 })
  heartbeatIntervalMinutes: number
  @Column({ name: 'receive_sms_enabled', type: 'boolean', default: false })
  receiveSMSEnabled: boolean
  @Column({ name: 'sms_send_delay_seconds', type: 'int', default: 5 })
  smsSendDelaySeconds: number
  @Column({
    name: 'last_heartbeat',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  lastHeartbeat?: Date

  @Column({ name: 'battery_info', type: 'json', nullable: true })
  batteryInfo?: Record<string, unknown>
  @Column({ name: 'network_info', type: 'json', nullable: true })
  networkInfo?: Record<string, unknown>
  @Column({ name: 'app_version_info', type: 'json', nullable: true })
  appVersionInfo?: Record<string, unknown>
  @Column({ name: 'device_uptime_info', type: 'json', nullable: true })
  deviceUptimeInfo?: Record<string, unknown>
  @Column({ name: 'memory_info', type: 'json', nullable: true })
  memoryInfo?: Record<string, unknown>
  @Column({ name: 'storage_info', type: 'json', nullable: true })
  storageInfo?: Record<string, unknown>
  @Column({ name: 'system_info', type: 'json', nullable: true })
  systemInfo?: Record<string, unknown>
  @Column({ name: 'sim_info', type: 'json', nullable: true })
  simInfo?: Record<string, unknown>
  @Column({ name: 'sim_numbers', type: 'json', nullable: true })
  simNumbers?: Array<{ slotIndex: number; phoneNumber: string }>
  @Column({ name: 'power_info', type: 'json', nullable: true })
  powerInfo?: Record<string, unknown>
  @Column({ name: 'app_state_info', type: 'json', nullable: true })
  appStateInfo?: Record<string, unknown>

  @Column({
    name: 'config_overrides',
    type: 'json',
    nullable: true,
    select: false,
  })
  configOverrides?: Record<string, unknown>
  @Column({
    name: 'last_pending_poll_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
    select: false,
  })
  lastPendingPollAt?: Date
  @Column({
    name: 'install_id',
    type: 'varchar',
    length: 255,
    nullable: true,
    select: false,
  })
  installId?: string
  @Column({
    name: 'push_install_id',
    type: 'varchar',
    length: 255,
    nullable: true,
    select: false,
  })
  pushInstallId?: string
  @Column({ name: 'pull_info', type: 'json', nullable: true, select: false })
  pullInfo?: Record<string, unknown>
  @Column({
    name: 'last_claim_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
    select: false,
  })
  lastClaimAt?: Date
  @Column({
    name: 'dispatch_busy_until',
    type: 'datetime',
    precision: 3,
    nullable: true,
    select: false,
  })
  dispatchBusyUntil?: Date
  @Column({
    name: 'dispatch_priority_busy_until',
    type: 'datetime',
    precision: 3,
    nullable: true,
    select: false,
  })
  dispatchPriorityBusyUntil?: Date
  @Column({ name: 'api_key_id', ...idColumn(), nullable: true, select: false })
  apiKey?: string
  @Column({
    name: 'install_source',
    type: 'varchar',
    length: 32,
    nullable: true,
    select: false,
  })
  installSource?: string
  @Column({
    name: 'installer_package',
    type: 'varchar',
    length: 255,
    nullable: true,
    select: false,
  })
  installerPackage?: string
  @Column({
    name: 'initiating_package',
    type: 'varchar',
    length: 255,
    nullable: true,
    select: false,
  })
  initiatingPackage?: string
  @Column({
    name: 'app_version_history',
    type: 'json',
    nullable: true,
    select: false,
  })
  appVersionHistory?: unknown[]
  @Column({
    name: 'app_version_key',
    type: 'text',
    nullable: true,
    select: false,
  })
  appVersionKey?: string
  @Column({
    name: 'app_version_last_seen_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
    select: false,
  })
  appVersionLastSeenAt?: Date
  @Column({
    name: 'app_version_flap_count',
    type: 'int',
    nullable: true,
    select: false,
  })
  appVersionFlapCount?: number
  @Column({
    name: 'closed_notice_ids',
    type: 'json',
    nullable: true,
    select: false,
  })
  closedNoticeIds?: string[]
  @Column({ type: 'int', default: 0 })
  __v: number
  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date
  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date

  toJSON() {
    const result = { ...this } as Record<string, unknown>
    for (const key of DEVICE_HIDDEN_FIELDS) delete result[key]
    return result
  }
}

export const DEVICE_HIDDEN_FIELDS = [
  'apiKey',
  'fcmToken',
  'serial',
  'fcmTokenUpdatedAt',
  'fcmTokenInvalidatedAt',
  'fcmTokenInvalidReason',
  'configOverrides',
  'lastPendingPollAt',
  'installId',
  'pushInstallId',
  'pullInfo',
  'lastClaimAt',
  'dispatchBusyUntil',
  'dispatchPriorityBusyUntil',
  'installSource',
  'installerPackage',
  'initiatingPackage',
  'appVersionHistory',
  'appVersionKey',
  'appVersionLastSeenAt',
  'appVersionFlapCount',
  'closedNoticeIds',
] as const

@Entity('device_tombstones')
@Index('UQ_device_tombstones_device', ['deviceId'], { unique: true })
@Index('IDX_device_tombstones_user_deleted', ['userId', 'deletedAt'])
export class DeviceTombstoneEntity {
  @PrimaryColumn({ name: 'id', ...idColumn() })
  _id: string
  @Column({ name: 'device_id', ...idColumn() })
  deviceId: string
  @Column({ name: 'user_id', ...idColumn() })
  userId: string
  @Column({ name: 'deleted_at', type: 'datetime', precision: 3 })
  deletedAt: Date
  @Column({ type: 'json', nullable: true })
  device?: Record<string, unknown>
  @Column({ type: 'int', default: 0 })
  __v: number
  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date
  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}

@Entity('sms')
@Index('IDX_sms_device_type_received', ['device', 'type', 'receivedAt'])
@Index('IDX_sms_user_created_type', ['user', 'createdAt', 'type'])
@Index('IDX_sms_device_status_requested', ['device', 'status', 'requestedAt'])
@Index('IDX_sms_batch', ['smsBatch'])
export class SmsEntity {
  @PrimaryColumn({ name: 'id', ...idColumn() })
  _id: string
  @Column({ name: 'user_id', ...idColumn() })
  user: string
  @Column({ name: 'device_id', ...idColumn() })
  device: string
  @Column({ name: 'sms_batch_id', ...idColumn(), nullable: true })
  smsBatch?: string
  @Column({ type: 'text', nullable: true })
  message?: string
  @Column({ type: 'boolean', default: false })
  encrypted: boolean
  @Column({ name: 'encrypted_message', type: 'text', nullable: true })
  encryptedMessage?: string
  @Column({ type: 'varchar', length: 24 })
  type: string
  @Column({ type: 'varchar', length: 255, nullable: true })
  sender?: string
  @Column({
    name: 'received_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  receivedAt?: Date
  @Column({ type: 'varchar', length: 255, nullable: true })
  recipient?: string
  @Column({
    name: 'requested_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  requestedAt?: Date
  @Column({
    name: 'dispatch_due_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  dispatchDueAt?: Date
  @Column({
    name: 'dispatched_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  dispatchedAt?: Date
  @Column({ name: 'dispatch_attempts', type: 'int', nullable: true })
  dispatchAttempts?: number
  @Column({
    name: 'push_received_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  pushReceivedAt?: Date
  @Column({
    name: 'send_attempted_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  sendAttemptedAt?: Date
  @Column({ name: 'sent_at', type: 'datetime', precision: 3, nullable: true })
  sentAt?: Date
  @Column({
    name: 'delivered_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  deliveredAt?: Date
  @Column({ name: 'failed_at', type: 'datetime', precision: 3, nullable: true })
  failedAt?: Date
  @Column({ name: 'error_code', type: 'varchar', length: 255, nullable: true })
  errorCode?: string
  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage?: string
  @Column({ name: 'issue_history', type: 'json', nullable: true })
  issueHistory?: unknown[]
  @Column({ type: 'varchar', length: 24, default: 'pending' })
  status: string
  @Column({ name: 'sim_subscription_id', type: 'int', nullable: true })
  simSubscriptionId?: number
  @Column({ name: 'sim_slot_index', type: 'int', nullable: true })
  simSlotIndex?: number
  @Column({ name: 'sim_used', type: 'json', nullable: true })
  simUsed?: Record<string, unknown>
  @Column({ type: 'json', nullable: true, select: false })
  metadata?: Record<string, any>
  @Column({ name: 'over_limit', type: 'boolean', nullable: true })
  overLimit?: boolean
  @Column({
    name: 'original_created_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  originalCreatedAt?: Date
  @Column({ type: 'int', default: 0 })
  __v: number
  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date
  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date

  toJSON() {
    const result = { ...this } as Record<string, unknown>
    delete result.metadata
    return result
  }
}

@Entity('sms_batches')
@Index('IDX_sms_batches_user_created', ['user', 'createdAt'])
export class SmsBatchEntity {
  @PrimaryColumn({ name: 'id', ...idColumn() })
  _id: string
  @Column({ name: 'user_id', ...idColumn() })
  user: string
  @Column({ name: 'device_id', ...idColumn(), nullable: true })
  device?: string
  @Column({ type: 'text', nullable: true })
  message?: string
  @Column({ type: 'boolean', default: false })
  encrypted: boolean
  @Column({ name: 'encrypted_message', type: 'text', nullable: true })
  encryptedMessage?: string
  @Column({ name: 'recipient_count', type: 'int', nullable: true })
  recipientCount?: number
  @Column({ name: 'recipient_preview', type: 'text', nullable: true })
  recipientPreview?: string
  @Column({ name: 'success_count', type: 'int', default: 0 })
  successCount: number
  @Column({ name: 'failure_count', type: 'int', default: 0 })
  failureCount: number
  @Column({ name: 'pending_count', type: 'int', nullable: true })
  pendingCount?: number
  @Column({ name: 'dispatched_count', type: 'int', nullable: true })
  dispatchedCount?: number
  @Column({ name: 'sent_count', type: 'int', nullable: true })
  sentCount?: number
  @Column({ name: 'delivered_count', type: 'int', nullable: true })
  deliveredCount?: number
  @Column({ name: 'unknown_count', type: 'int', nullable: true })
  unknownCount?: number
  @Column({ type: 'varchar', length: 32, default: 'pending' })
  status: string
  @Column({ type: 'text', nullable: true })
  error?: string
  @Column({
    name: 'completed_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  completedAt?: Date | null
  @Column({
    name: 'status_checked_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  statusCheckedAt?: Date
  @Column({ type: 'json', nullable: true })
  metadata?: Record<string, any>
  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  source?: string
  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  client?: string
  @Column({
    name: 'client_version',
    type: 'varchar',
    length: 64,
    nullable: true,
    select: false,
  })
  clientVersion?: string
  @Column({ name: 'api_key_id', ...idColumn(), nullable: true, select: false })
  apiKey?: string
  @Column({ type: 'int', default: 0 })
  __v: number
  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date
  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date

  toJSON() {
    const result = { ...this }
    delete result.source
    delete result.client
    delete result.clientVersion
    delete result.apiKey
    return result
  }
}

@Entity('appconfigs')
export class AppConfigEntity {
  @PrimaryColumn({ name: 'id', type: 'varchar', length: 64 })
  _id: string
  @Column({ type: 'json', nullable: true })
  values?: Record<string, unknown>
  @Column({
    name: 'updated_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  updatedAt?: Date
  @Column({ name: 'updated_by', type: 'json', nullable: true })
  updatedBy?: unknown
  @Column({ type: 'json', nullable: true })
  env?: Record<string, unknown>
  @Column({
    name: 'env_updated_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  envUpdatedAt?: Date
}

@Entity('sms_part_reports')
@Index('UQ_sms_part_reports_sms_key', ['sms', 'key'], { unique: true })
@Index('IDX_sms_part_reports_received_at', ['receivedAt'])
export class SmsPartReportEntity {
  @PrimaryColumn({ name: 'id', ...idColumn() })
  _id: string
  @Column({ name: 'sms_id', ...idColumn() })
  sms: string
  @Column({ name: 'device_id', ...idColumn() })
  device: string
  @Column({ name: 'user_id', ...idColumn(), nullable: true })
  user?: string
  @Column({ type: 'varchar', length: 128 })
  key: string
  @Column({ name: 'part_index', type: 'int' })
  partIndex: number
  @Column({ name: 'part_count', type: 'int' })
  partCount: number
  @Column({ type: 'varchar', length: 64 })
  status: string
  @Column({ type: 'datetime', precision: 3, nullable: true })
  at?: Date
  @Column({ name: 'result_code', type: 'int', nullable: true })
  resultCode?: number
  @Column({ name: 'radio_error_code', type: 'int', nullable: true })
  radioErrorCode?: number
  @Column({ name: 'delivery_report', type: 'json', nullable: true })
  deliveryReport?: Record<string, unknown>
  @Column({ name: 'received_at', type: 'datetime', precision: 3 })
  receivedAt: Date
  @Column({ type: 'int', default: 0 })
  __v: number
}
