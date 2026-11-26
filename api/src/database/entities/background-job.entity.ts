import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm'

@Entity('background_jobs')
@Index('UQ_background_jobs_queue_job_id', ['queue', 'jobId'], {
  unique: true,
})
@Index('IDX_background_jobs_ready', [
  'queue',
  'state',
  'availableAt',
  'priority',
])
@Index('IDX_background_jobs_expired_lease', ['state', 'lockedUntil'])
export class BackgroundJobEntity {
  @PrimaryColumn({ type: 'char', length: 36, collation: 'ascii_bin' })
  id: string

  @Column({ type: 'varchar', length: 60 })
  queue: string

  @Column({ type: 'varchar', length: 100 })
  name: string

  @Column({ name: 'job_id', type: 'varchar', length: 190, nullable: true })
  jobId?: string

  @Column({ type: 'json' })
  payload: Record<string, unknown>

  @Column({ type: 'varchar', length: 16, default: 'waiting' })
  state: 'waiting' | 'active' | 'completed' | 'failed'

  @Column({ type: 'int', default: 0 })
  priority: number

  @Column({ name: 'available_at', type: 'datetime', precision: 3 })
  availableAt: Date

  @Column({ type: 'int', unsigned: true, default: 0 })
  attempts: number

  @Column({ name: 'max_attempts', type: 'int', unsigned: true, default: 1 })
  maxAttempts: number

  @Column({ name: 'backoff_ms', type: 'int', unsigned: true, nullable: true })
  backoffMs?: number

  @Column({
    name: 'locked_by',
    type: 'char',
    length: 36,
    collation: 'ascii_bin',
    nullable: true,
  })
  lockedBy?: string

  @Column({ name: 'locked_until', type: 'datetime', precision: 3, nullable: true })
  lockedUntil?: Date

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError?: string

  @Column({ name: 'finished_at', type: 'datetime', precision: 3, nullable: true })
  finishedAt?: Date

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}
