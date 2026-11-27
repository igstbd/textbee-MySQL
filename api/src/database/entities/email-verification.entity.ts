import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm'

@Entity('email_verifications')
@Index('IDX_email_verifications_user_created_at', ['user', 'createdAt'])
@Index('IDX_email_verifications_user_expires_at', ['user', 'expiresAt'])
export class EmailVerificationEntity {
  @PrimaryColumn({
    name: 'id',
    type: 'char',
    length: 24,
    collation: 'ascii_bin',
  })
  _id: string

  @Column({ type: 'char', length: 24, collation: 'ascii_bin' })
  user: string

  @Column({ name: 'verification_code', type: 'varchar', length: 255 })
  verificationCode: string

  @Column({ name: 'expires_at', type: 'datetime', precision: 3 })
  expiresAt: Date

  @Column({ type: 'varchar', length: 320, nullable: true })
  email?: string

  @Column({ type: 'varchar', length: 32, nullable: true })
  source?: string

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date
}
