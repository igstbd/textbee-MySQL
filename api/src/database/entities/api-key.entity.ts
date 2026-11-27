import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm'

@Entity('api_keys')
@Index('IDX_api_keys_user_created_at', ['user', 'createdAt'])
@Index('UQ_api_keys_sha256', ['hashedApiKeySha256'], { unique: true })
@Index('IDX_api_keys_masked_key', ['apiKey'])
export class ApiKeyEntity {
  @PrimaryColumn({
    name: 'id',
    type: 'char',
    length: 24,
    collation: 'ascii_bin',
  })
  _id: string

  @Column({ name: 'api_key', type: 'varchar', length: 64 })
  apiKey: string

  @Column({ type: 'varchar', length: 255, default: 'API Key' })
  name: string

  @Column({
    name: 'hashed_api_key',
    type: 'varchar',
    length: 255,
    select: false,
  })
  hashedApiKey: string

  @Column({
    name: 'hashed_api_key_sha256',
    type: 'char',
    length: 64,
    nullable: true,
    select: false,
  })
  hashedApiKeySha256?: string

  @Column({ type: 'char', length: 24, collation: 'ascii_bin' })
  user: string

  @Column({ name: 'usage_count', type: 'int', unsigned: true, default: 0 })
  usageCount: number

  @Column({
    name: 'last_used_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  lastUsedAt?: Date

  @Column({
    name: 'revoked_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  revokedAt?: Date

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date
}
