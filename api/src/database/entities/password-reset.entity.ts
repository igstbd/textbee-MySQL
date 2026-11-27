import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm'

@Entity('password_resets')
@Index('IDX_password_resets_user_created_at', ['user', 'createdAt'])
@Index('IDX_password_resets_user_expires_at', ['user', 'expiresAt'])
export class PasswordResetEntity {
  @PrimaryColumn({
    name: 'id',
    type: 'char',
    length: 24,
    collation: 'ascii_bin',
  })
  _id: string

  @Column({ type: 'char', length: 24, collation: 'ascii_bin' })
  user: string

  @Column({ type: 'varchar', length: 255 })
  otp: string

  @Column({ name: 'expires_at', type: 'datetime', precision: 3 })
  expiresAt: Date

  @Column({ type: 'int', unsigned: true, default: 0 })
  attempts: number

  @Column({ type: 'varchar', length: 320, nullable: true })
  email?: string

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date
}
