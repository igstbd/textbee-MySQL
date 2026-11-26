import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm'

export interface UserOnboarding {
  completedAt?: Date
  currentStepId?: string
  skippedStepIds?: string[]
}

@Entity('users')
@Index('UQ_users_email', ['email'], { unique: true })
@Index('UQ_users_google_id', ['googleId'], { unique: true })
@Index('IDX_users_signup_source_created_at', ['signupSource', 'createdAt'])
@Index('IDX_users_signup_country_created_at', ['signupCountry', 'createdAt'])
@Index('IDX_users_signup_device_created_at', ['signupDevice', 'createdAt'])
@Index('IDX_users_email_verified_at', ['emailVerifiedAt'])
export class UserEntity {
  @PrimaryColumn({
    name: 'id',
    type: 'char',
    length: 24,
    collation: 'ascii_bin',
  })
  _id: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  name?: string

  @Column({ type: 'varchar', length: 320 })
  email: string

  @Column({
    name: 'google_id',
    type: 'varchar',
    length: 255,
    nullable: true,
    collation: 'utf8mb4_bin',
  })
  googleId?: string

  @Column({ type: 'varchar', length: 2048, nullable: true })
  avatar?: string

  @Column({ type: 'varchar', length: 64, nullable: true })
  phone?: string

  @Column({ type: 'varchar', length: 255, nullable: true, select: false })
  password?: string

  @Column({ type: 'varchar', length: 16, default: 'REGULAR' })
  role: string

  @Column({
    name: 'last_login_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  lastLoginAt?: Date

  @Column({
    name: 'email_verified_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  emailVerifiedAt?: Date

  @Column({
    name: 'email_verification_waived_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
    select: false,
  })
  emailVerificationWaivedAt?: Date

  @Column({
    name: 'email_verification_waived_reason',
    type: 'text',
    nullable: true,
    select: false,
  })
  emailVerificationWaivedReason?: string

  @Column({ name: 'is_banned', type: 'boolean', default: false })
  isBanned: boolean

  @Column({
    name: 'account_deletion_requested_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  accountDeletionRequestedAt?: Date

  @Column({ name: 'account_deletion_reason', type: 'text', nullable: true })
  accountDeletionReason?: string

  @Column({ type: 'json', nullable: true })
  meta?: Record<string, unknown>

  @Column({
    name: 'signup_source',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  signupSource?: string

  @Column({
    name: 'signup_device',
    type: 'varchar',
    length: 32,
    nullable: true,
  })
  signupDevice?: string

  @Column({ type: 'json', nullable: true })
  client?: Record<string, unknown>

  @Column({ name: 'signup_country', type: 'char', length: 2, nullable: true })
  signupCountry?: string

  @Column({ name: 'signup_location', type: 'json', nullable: true })
  signupLocation?: Record<string, unknown>

  @Column({ type: 'json', nullable: true })
  access?: Record<string, unknown>

  @Column({ type: 'json', nullable: true })
  attribution?: Record<string, unknown>

  @Column({ name: 'marketing_opt_in', type: 'boolean', nullable: true })
  marketingOptIn?: boolean

  @Column({ name: 'email_preferences', type: 'json', nullable: true })
  emailPreferences?: Record<string, unknown>

  @Column({ type: 'json', nullable: true })
  milestones?: Record<string, unknown>

  @Column({ type: 'json', nullable: true })
  rollup?: Record<string, unknown>

  @Column({ type: 'json', nullable: true })
  onboarding?: UserOnboarding

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}
