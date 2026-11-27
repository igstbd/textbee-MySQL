import { Column, Entity, Index, PrimaryColumn } from 'typeorm'

@Entity('access_footprints')
@Index('UQ_access_footprints_origin', ['user', 'channel', 'ip'], {
  unique: true,
})
@Index('IDX_access_footprints_last_seen_at', ['lastSeenAt'])
@Index('IDX_access_footprints_user_channel', ['user', 'channel'])
export class AccessFootprintEntity {
  @PrimaryColumn({
    name: 'id',
    type: 'char',
    length: 24,
    collation: 'ascii_bin',
  })
  _id: string

  @Column({ type: 'char', length: 24, collation: 'ascii_bin' })
  user: string

  @Column({ type: 'varchar', length: 16 })
  channel: string

  @Column({ type: 'varchar', length: 64 })
  ip: string

  @Column({ type: 'varchar', length: 2, nullable: true })
  country?: string

  @Column({ type: 'varchar', length: 128, nullable: true })
  region?: string

  @Column({ name: 'region_code', type: 'varchar', length: 32, nullable: true })
  regionCode?: string

  @Column({ type: 'varchar', length: 128, nullable: true })
  city?: string

  @Column({ type: 'varchar', length: 128, nullable: true })
  timezone?: string

  @Column({ type: 'int', unsigned: true, nullable: true })
  asn?: number

  @Column({ type: 'varchar', length: 64, nullable: true })
  client?: string

  @Column({
    name: 'api_key',
    type: 'char',
    length: 24,
    nullable: true,
    collation: 'ascii_bin',
  })
  apiKey?: string

  @Column({ name: 'first_seen_at', type: 'datetime', precision: 3 })
  firstSeenAt: Date

  @Column({ name: 'last_seen_at', type: 'datetime', precision: 3 })
  lastSeenAt: Date
}
