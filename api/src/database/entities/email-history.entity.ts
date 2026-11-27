import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm'

@Entity('email_history')
@Index('IDX_email_history_user_changed_at', ['user', 'changedAt'])
@Index('IDX_email_history_user_source_changed_at', [
  'user',
  'source',
  'changedAt',
])
export class EmailHistoryEntity {
  @PrimaryColumn({
    name: 'id',
    type: 'char',
    length: 24,
    collation: 'ascii_bin',
  })
  _id: string

  @Column({ type: 'char', length: 24, collation: 'ascii_bin' })
  user: string

  @Column({ name: 'old_email', type: 'varchar', length: 320 })
  oldEmail: string

  @Column({ name: 'new_email', type: 'varchar', length: 320 })
  newEmail: string

  @Column({ type: 'varchar', length: 16 })
  source: string

  @Column({ type: 'varchar', length: 255, nullable: true })
  reason?: string

  @Column({
    name: 'old_email_verified_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  oldEmailVerifiedAt?: Date

  @Column({ name: 'changed_at', type: 'datetime', precision: 3 })
  changedAt: Date

  @Column({ type: 'json', nullable: true })
  actor?: unknown

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date
}
