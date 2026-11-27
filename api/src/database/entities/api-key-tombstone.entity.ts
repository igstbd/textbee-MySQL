import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm'

@Entity('api_key_tombstones')
@Index('IDX_api_key_tombstones_user_deleted_at', ['userId', 'deletedAt'])
export class ApiKeyTombstoneEntity {
  @PrimaryColumn({
    name: 'api_key_id',
    type: 'char',
    length: 24,
    collation: 'ascii_bin',
  })
  apiKeyId: string

  @Column({ name: 'user_id', type: 'char', length: 24, collation: 'ascii_bin' })
  userId: string

  @Column({ name: 'deleted_at', type: 'datetime', precision: 3 })
  deletedAt: Date

  @Column({ name: 'api_key', type: 'json', nullable: true })
  apiKey?: Record<string, unknown>

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date
}
