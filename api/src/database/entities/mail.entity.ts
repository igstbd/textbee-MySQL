import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm'

@Entity('sent_emails')
@Index('IDX_sent_emails_user_sent_at', ['user', 'sentAt'])
@Index('IDX_sent_emails_sent_at', ['sentAt'])
@Index('IDX_sent_emails_type_sent_at', ['type', 'sentAt'])
@Index('UQ_sent_emails_backfill_key', ['backfillKey'], { unique: true })
export class SentEmailEntity {
  @PrimaryColumn({ type: 'char', length: 24, collation: 'ascii_bin' })
  id: string

  @Column({ type: 'varchar', length: 16 })
  source: 'api' | 'plus' | 'backfill'

  @Column({ type: 'varchar', length: 100, nullable: true })
  category?: string

  @Column({ type: 'varchar', length: 100, nullable: true })
  type?: string

  @Column({
    name: 'user_id',
    type: 'char',
    length: 24,
    nullable: true,
    collation: 'ascii_bin',
  })
  user?: string | null

  @Column({ type: 'json' })
  to: string[]

  @Column({ type: 'json' })
  cc: string[]

  @Column({ type: 'varchar', length: 320, nullable: true })
  from?: string

  @Column({ name: 'reply_to', type: 'varchar', length: 320, nullable: true })
  replyTo?: string

  @Column({ type: 'varchar', length: 998, nullable: true })
  subject?: string

  @Column({ type: 'longtext', nullable: true })
  html?: string | null

  @Column({ type: 'varchar', length: 16 })
  status: 'sent' | 'failed' | 'skipped'

  @Column({ type: 'text', nullable: true })
  error?: string

  @Column({
    name: 'provider_message_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  providerMessageId?: string

  @Column({ name: 'provider_response', type: 'text', nullable: true })
  providerResponse?: string

  @Column({ type: 'json' })
  meta: Record<string, any>

  @Column({ name: 'sent_at', type: 'datetime', precision: 3 })
  sentAt: Date

  @Column({
    name: 'backfill_key',
    type: 'varchar',
    length: 190,
    nullable: true,
  })
  backfillKey?: string

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}

@Entity('email_templates')
export class EmailTemplateEntity {
  @PrimaryColumn({ type: 'varchar', length: 100 })
  key: string

  @Column({ type: 'text', nullable: true })
  subject?: string

  @Column({ type: 'text', nullable: true })
  preheader?: string

  @Column({ type: 'longtext', nullable: true })
  body?: string

  @Column({ name: 'base_subject', type: 'text', nullable: true })
  baseSubject?: string

  @Column({ name: 'base_preheader', type: 'text', nullable: true })
  basePreheader?: string

  @Column({ name: 'base_body', type: 'longtext', nullable: true })
  baseBody?: string

  @Column({ type: 'boolean', nullable: true })
  enabled?: boolean

  @Column({ type: 'int', default: 1 })
  version: number

  @Column({ name: 'updated_by', type: 'varchar', length: 255, nullable: true })
  updatedBy?: string

  @Column({ type: 'json' })
  history: Array<Record<string, any>>

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt?: Date
}

@Entity('email_suppressions')
export class EmailSuppressionEntity {
  @PrimaryColumn({ type: 'varchar', length: 320 })
  email: string

  @Column({ type: 'varchar', length: 16 })
  reason: 'bounce' | 'complaint'

  @Column({ type: 'varchar', length: 32, default: 'ses' })
  source: string

  @Column({ type: 'datetime', precision: 3 })
  at: Date

  @Column({ type: 'varchar', length: 200, nullable: true })
  detail?: string
}
