import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm'

@Entity('support_messages')
@Index('IDX_support_messages_user_created_at', ['user', 'createdAt'])
@Index('IDX_support_messages_user_category', ['user', 'category'])
export class SupportMessageEntity {
  @PrimaryColumn({ type: 'char', length: 24, collation: 'ascii_bin' })
  id: string

  @Column({
    name: 'user_id',
    type: 'char',
    length: 24,
    nullable: true,
    collation: 'ascii_bin',
  })
  user?: string | null

  @Column({ type: 'varchar', length: 255 })
  name: string

  @Column({ type: 'varchar', length: 320 })
  email: string

  @Column({ type: 'varchar', length: 64, nullable: true })
  phone?: string

  @Column({ type: 'varchar', length: 64 })
  category: string

  @Column({ type: 'text' })
  message: string

  @Column({ type: 'varchar', length: 45, nullable: true })
  ip?: string

  @Column({ name: 'user_agent', type: 'text', nullable: true })
  userAgent?: string

  @Column({ type: 'varchar', length: 32, default: 'RECEIVED' })
  type: string

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}
