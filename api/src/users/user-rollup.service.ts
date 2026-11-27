import { Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, Repository } from 'typeorm'
import { ApiKeyEntity } from '../database/entities/api-key.entity'
import { DeviceEntity, SmsEntity } from '../database/entities/gateway.entity'
import { UserEntity } from '../database/entities/user.entity'

interface RollupFacts {
  deviceCount: number
  apiKeyCount: number
  totalSentSms: number
  minAppVersionCode?: number
}

@Injectable()
export class UserRollupService {
  private readonly logger = new Logger(UserRollupService.name)

  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    @InjectRepository(ApiKeyEntity)
    private readonly apiKeyRepository: Repository<ApiKeyEntity>,
    @InjectRepository(DeviceEntity)
    private readonly deviceRepository: Repository<DeviceEntity>,
    @InjectRepository(SmsEntity)
    private readonly smsRepository: Repository<SmsEntity>,
    private readonly dataSource: DataSource,
  ) {}

  async recomputeForUser(
    userId: string | { toString(): string },
  ): Promise<void> {
    const id = String(userId)
    const facts = await this.factsFor(id)
    await this.writeRollup(id, facts)
  }

  async refreshQuietly(
    userId: string | { toString(): string } | undefined,
  ): Promise<void> {
    if (!userId) return
    try {
      await this.recomputeForUser(String(userId))
    } catch (error) {
      this.logger.warn(
        `Could not refresh rollup for ${String(userId)}: ${error?.message ?? error}`,
      )
    }
  }

  private deviceFacts(userIds: string[]) {
    return this.deviceRepository
      .createQueryBuilder('device')
      .select('device.user', 'user')
      .addSelect('COUNT(*)', 'deviceCount')
      .addSelect('COALESCE(SUM(device.sentSMSCount), 0)', 'totalSentSms')
      .addSelect(
        "MIN(COALESCE(CAST(JSON_UNQUOTE(JSON_EXTRACT(device.appVersionInfo, '$.versionCode')) AS UNSIGNED), device.appVersionCode))",
        'minAppVersionCode',
      )
      .where('device.user IN (:...ids)', { ids: userIds })
      .groupBy('device.user')
      .getRawMany()
  }

  private async factsForMany(
    userIds: string[],
  ): Promise<Map<string, RollupFacts>> {
    if (!userIds.length) return new Map()
    const [devices, apiKeys] = await Promise.all([
      this.deviceFacts(userIds),
      this.apiKeyRepository
        .createQueryBuilder('key')
        .select('key.user', 'user')
        .addSelect('COUNT(*)', 'apiKeyCount')
        .where('key.user IN (:...ids)', { ids: userIds })
        .andWhere('key.revokedAt IS NULL')
        .groupBy('key.user')
        .getRawMany(),
    ])
    const byId = new Map<string, RollupFacts>(
      userIds.map((id) => [
        id,
        { deviceCount: 0, apiKeyCount: 0, totalSentSms: 0 },
      ]),
    )
    for (const row of devices) {
      const facts = byId.get(String(row.user))
      if (!facts) continue
      facts.deviceCount = Number(row.deviceCount ?? 0)
      facts.totalSentSms = Number(row.totalSentSms ?? 0)
      facts.minAppVersionCode =
        row.minAppVersionCode == null
          ? undefined
          : Number(row.minAppVersionCode)
    }
    for (const row of apiKeys) {
      const facts = byId.get(String(row.user))
      if (facts) facts.apiKeyCount = Number(row.apiKeyCount ?? 0)
    }
    return byId
  }

  private async factsFor(userId: string): Promise<RollupFacts> {
    const [devices, apiKeyCount] = await Promise.all([
      this.deviceFacts([userId]),
      this.apiKeyRepository
        .createQueryBuilder('key')
        .where('key.user = :user', { user: userId })
        .andWhere('key.revokedAt IS NULL')
        .getCount(),
    ])
    const device = devices[0]
    return {
      deviceCount: Number(device?.deviceCount ?? 0),
      apiKeyCount,
      totalSentSms: Number(device?.totalSentSms ?? 0),
      minAppVersionCode:
        device?.minAppVersionCode == null
          ? undefined
          : Number(device.minAppVersionCode),
    }
  }

  private async writeRollup(userId: string, facts: RollupFacts): Promise<void> {
    const json = JSON.stringify({
      deviceCount: facts.deviceCount,
      apiKeyCount: facts.apiKeyCount,
      totalSentSms: facts.totalSentSms,
      ...(facts.minAppVersionCode !== undefined && {
        minAppVersionCode: facts.minAppVersionCode,
      }),
      computedAt: new Date().toISOString(),
    })
    await this.userRepository.query(
      'UPDATE users SET rollup = CAST(? AS JSON) WHERE id = ?',
      [json, userId],
    )
  }

  async recomputeAll(options?: {
    batchSize?: number
    onlyMissing?: boolean
    staleAfterDays?: number
    maxAccounts?: number
  }): Promise<number> {
    const batchSize = options?.batchSize ?? 500
    const maxAccounts = options?.maxAccounts ?? Infinity
    let processed = 0
    let lastId: string | undefined

    for (;;) {
      if (processed >= maxAccounts) break
      const query = this.userRepository
        .createQueryBuilder('user')
        .select('user._id', 'id')
        .orderBy('user._id', 'ASC')
        .take(Math.min(batchSize, maxAccounts - processed))
      if (lastId) query.andWhere('user._id > :lastId', { lastId })

      if (options?.staleAfterDays !== undefined) {
        const cutoff = new Date(
          Date.now() - options.staleAfterDays * 24 * 60 * 60 * 1000,
        ).toISOString()
        query.andWhere(
          "(JSON_CONTAINS_PATH(user.rollup, 'one', '$.computedAt') = 0 OR JSON_UNQUOTE(JSON_EXTRACT(user.rollup, '$.computedAt')) < :cutoff)",
          { cutoff },
        )
      } else if (options?.onlyMissing) {
        query.andWhere(
          "JSON_CONTAINS_PATH(user.rollup, 'one', '$.computedAt') = 0",
        )
      }

      const page = await query.getRawMany<{ id: string }>()
      if (!page.length) break
      const ids = page.map((row) => row.id)
      const facts = await this.factsForMany(ids)
      await Promise.all(ids.map((id) => this.writeRollup(id, facts.get(id))))
      processed += page.length
      lastId = ids[ids.length - 1]
    }
    return processed
  }

  private async derivedMilestonesForMany(
    userIds: string[],
  ): Promise<Map<string, Record<string, Date | undefined>>> {
    if (!userIds.length) return new Map()
    const [devices, apiKeys, sms, paid] = await Promise.all([
      this.deviceRepository
        .createQueryBuilder('device')
        .select('device.user', 'user')
        .addSelect('MIN(device.createdAt)', 'at')
        .where('device.user IN (:...ids)', { ids: userIds })
        .groupBy('device.user')
        .getRawMany(),
      this.apiKeyRepository
        .createQueryBuilder('key')
        .select('key.user', 'user')
        .addSelect('MIN(key.createdAt)', 'at')
        .where('key.user IN (:...ids)', { ids: userIds })
        .groupBy('key.user')
        .getRawMany(),
      this.smsRepository
        .createQueryBuilder('sms')
        .select('sms.user', 'user')
        .addSelect('MIN(sms.createdAt)', 'at')
        .where('sms.user IN (:...ids)', { ids: userIds })
        .groupBy('sms.user')
        .getRawMany(),
      this.dataSource.query(
        `SELECT user_id AS user, MIN(COALESCE(subscription_start_date, created_at)) AS at
         FROM subscriptions
         WHERE user_id IN (${userIds.map(() => '?').join(',')}) AND amount > 0
         GROUP BY user_id`,
        userIds,
      ),
    ])
    const groups: Array<[string, any[]]> = [
      ['firstDeviceAt', devices],
      ['firstApiKeyAt', apiKeys],
      ['firstSmsAt', sms],
      ['firstPaidAt', paid],
    ]
    const byId = new Map<string, Record<string, Date | undefined>>()
    for (const [field, rows] of groups) {
      for (const row of rows) {
        const id = String(row.user)
        const at = row.at ? new Date(row.at) : undefined
        if (at) byId.set(id, { ...(byId.get(id) ?? {}), [field]: at })
      }
    }
    return byId
  }

  async backfillMilestones(options?: { batchSize?: number }): Promise<number> {
    const batchSize = options?.batchSize ?? 500
    let processed = 0
    let lastId: string | undefined
    for (;;) {
      const query = this.userRepository
        .createQueryBuilder('user')
        .select(['user._id', 'user.milestones'])
        .orderBy('user._id', 'ASC')
        .take(batchSize)
      if (lastId) query.where('user._id > :lastId', { lastId })
      const users = await query.getMany()
      if (!users.length) break
      const ids = users.map((user) => user._id)
      const derived = await this.derivedMilestonesForMany(ids)
      for (const user of users) {
        const next = { ...(user.milestones ?? {}) }
        let changed = false
        for (const [field, at] of Object.entries(derived.get(user._id) ?? {})) {
          if (!at) continue
          const current = next[field]
          if (!current || new Date(current as string) > at) {
            next[field] = at
            changed = true
          }
        }
        if (changed) {
          await this.userRepository.query(
            'UPDATE users SET milestones = CAST(? AS JSON) WHERE id = ?',
            [JSON.stringify(next), user._id],
          )
          processed++
        }
      }
      lastId = users[users.length - 1]._id
    }
    return processed
  }

  async countMissing(): Promise<number> {
    return this.userRepository
      .createQueryBuilder('user')
      .where("JSON_CONTAINS_PATH(user.rollup, 'one', '$.computedAt') = 0")
      .getCount()
  }
}
