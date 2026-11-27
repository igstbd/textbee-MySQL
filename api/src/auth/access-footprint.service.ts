import { Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { randomBytes } from 'node:crypto'
import { DataSource, Repository } from 'typeorm'
import { AccessFootprintEntity } from '../database/entities/access-footprint.entity'
import {
  ClientLocation,
  canonicalAddress,
  resolveClientAddress,
} from '../common/client-address'
import {
  AccessChannel,
  RecentKeys,
  classifyChannel,
  classifyClient,
} from './access-footprint'

// An origin already recorded is not written again for this long. The row's
// lastSeenAt is therefore accurate to within the window, which is all a report
// over days or months needs.
const REFRESH_WINDOW_MS = 60 * 60 * 1000

// Ceiling on the keys held in memory. Reaching it costs an extra write for the
// evicted origin, never a wrong result.
const MAX_TRACKED_KEYS = 50_000

// Most distinct origins recorded per account and channel. An account behind a
// large NAT pool or a rotating egress can genuinely reach this; past it the
// known origins still refresh and new ones are not added, so one account can
// never grow the collection without bound.
const MAX_ORIGINS_PER_CHANNEL = 1000

const DUPLICATE_KEY = 11000

/**
 * Records the distinct origins an account is used from.
 *
 * Called from the guards on every authenticated request, so the common path
 * must cost nothing: an origin already seen in this process within the refresh
 * window returns before any query. A first sighting costs one upsert plus one
 * update of the account's summary.
 */
const FOOTPRINT_PLACE_FIELDS = [
  'region',
  'regionCode',
  'city',
  'timezone',
  'asn',
] as const

@Injectable()
export class AccessFootprintService {
  private readonly logger = new Logger(AccessFootprintService.name)
  private readonly recent = new RecentKeys<true>(
    REFRESH_WINDOW_MS,
    MAX_TRACKED_KEYS,
  )
  private readonly counts = new RecentKeys<number>(
    REFRESH_WINDOW_MS,
    MAX_TRACKED_KEYS,
  )

  constructor(
    @InjectRepository(AccessFootprintEntity)
    private footprintRepository: Repository<AccessFootprintEntity>,
    private readonly dataSource: DataSource,
  ) {}

  // Read at call time, so unsetting it and restarting is enough to stop.
  private isEnabled(): boolean {
    return process.env.ACCESS_FOOTPRINTS !== 'off'
  }

  /**
   * Never awaited by the guards and never throws: a request must not fail
   * because this could not be written.
   */
  record({ request }: { request: any }): void {
    if (!this.isEnabled()) return
    const userId = request?.user?._id
    if (!userId) return

    // A route that stacks both guards would otherwise record twice.
    if (request.accessTracked) return
    request.accessTracked = true

    const { ip: rawIp, country, ...location } = resolveClientAddress(request)
    const ip = canonicalAddress(rawIp)
    if (!ip) return

    const sdkClient = headerValue(request.headers?.['x-sdk-client'])
    const channel = classifyChannel({
      hasBearer: Boolean(request.headers?.authorization?.startsWith('Bearer ')),
      path: request.originalUrl ?? request.url,
      sdkClient,
    })

    const key = `${userId}|${channel}|${ip}`
    if (this.recent.has(key)) return
    this.recent.remember(key)

    const client = classifyClient({
      sdkClient,
      userAgent: headerValue(request.headers?.['user-agent']),
    })

    this.write({
      userId,
      channel,
      ip,
      country,
      location,
      client,
      apiKeyId: request.apiKey?._id,
      addressesSeen: request.user?.access?.addressesSeen ?? 0,
    }).catch((error) => {
      // The key is dropped so the next request retries rather than waiting out
      // the window on a write that never landed.
      this.recent.forget(key)
      if (error?.code === DUPLICATE_KEY) return
      this.logger.warn(
        `Failed to record an access origin: ${error?.message ?? error}`,
      )
    })
  }

  private async write({
    userId,
    channel,
    ip,
    country,
    location = {},
    client,
    apiKeyId,
    addressesSeen,
  }: {
    userId: string
    channel: AccessChannel
    ip: string
    country?: string
    location?: ClientLocation
    client?: string
    apiKeyId?: string
    addressesSeen: number
  }): Promise<void> {
    const now = new Date()
    let footprint = await this.footprintRepository.findOneBy({
      user: String(userId),
      channel,
      ip,
    })
    const atCeiling =
      addressesSeen >= MAX_ORIGINS_PER_CHANNEL &&
      (await this.channelCount(userId, channel)) >= MAX_ORIGINS_PER_CHANNEL
    if (!footprint && atCeiling) return

    let added = !footprint
    const placeFields: Record<string, string | number | null> = {}

    // Written as a set, so a newer reading never keeps an older city.
    if (Object.keys(location).length) {
      for (const field of FOOTPRINT_PLACE_FIELDS) {
        const value = location[field]
        placeFields[field] = value ?? null
      }
    }

    footprint ??= this.footprintRepository.create({
      _id: randomBytes(12).toString('hex'),
      user: String(userId),
      channel,
      ip,
      firstSeenAt: now,
    })
    Object.assign(footprint, {
      lastSeenAt: now,
      ...(country && { country }),
      ...placeFields,
      ...(client && { client }),
      ...(apiKeyId && { apiKey: String(apiKeyId) }),
    })
    try {
      await this.footprintRepository.save(footprint)
    } catch (error) {
      // Another request may have inserted this exact origin after our read.
      if (error?.code !== 'ER_DUP_ENTRY') throw error
      added = false
      footprint = await this.footprintRepository.findOneBy({
        user: String(userId),
        channel,
        ip,
      })
      if (!footprint) throw error
      Object.assign(footprint, {
        lastSeenAt: now,
        ...(country && { country }),
        ...placeFields,
        ...(client && { client }),
        ...(apiKeyId && { apiKey: String(apiKeyId) }),
      })
      await this.footprintRepository.save(footprint)
    }

    if (added) this.counts.forget(`${userId}|${channel}`)

    // Runs on a refresh too, not only on an insert. An address can be placed
    // in a different region later, and the summary would otherwise keep the
    // region it was first seen in while the row itself moved on. $addToSet
    // makes the repeat a no-op, and this only runs once an hour per origin.
    //
    // The counter is incremented only for a new row. If this update fails
    // after the row was written the counter runs low, which is the safe
    // direction: it is a pre-check before an exact count, so a low value
    // means the ceiling is checked properly rather than applied early.
    const append = (path: string) =>
      `IF(JSON_CONTAINS(COALESCE(JSON_EXTRACT(access, '${path}'), JSON_ARRAY()), CAST(? AS JSON)), COALESCE(JSON_EXTRACT(access, '${path}'), JSON_ARRAY()), JSON_ARRAY_APPEND(COALESCE(JSON_EXTRACT(access, '${path}'), JSON_ARRAY()), '$', CAST(? AS JSON)))`
    const assignments = [
      `access = JSON_SET(COALESCE(access, JSON_OBJECT()), '$.addressesSeen', COALESCE(JSON_EXTRACT(access, '$.addressesSeen'), 0) + ?, '$.updatedAt', CAST(? AS JSON), '$.channels', ${append('$.channels')}${country ? `, '$.countries', ${append('$.countries')}` : ''}${channel === 'web' && (country || location.city || location.timezone) ? `, '$.lastLocation', CAST(? AS JSON)` : ''})`,
    ]
    const values: unknown[] = [
      added ? 1 : 0,
      JSON.stringify(now.toISOString()),
      JSON.stringify(channel),
      JSON.stringify(channel),
    ]
    if (country) values.push(JSON.stringify(country), JSON.stringify(country))
    if (channel === 'web' && (country || location.city || location.timezone)) {
      values.push(
        JSON.stringify({ ...(country && { country }), ...location, at: now }),
      )
    }
    values.push(String(userId))
    await this.dataSource.query(
      `UPDATE users SET ${assignments.join(', ')} WHERE id = ?`,
      values,
    )
  }

  /** Counted from the collection, not from the summary, which never shrinks. */
  private async channelCount(
    userId: string,
    channel: AccessChannel,
  ): Promise<number> {
    const key = `${userId}|${channel}`
    const cached = this.counts.get(key)
    if (cached !== undefined) return cached

    const count = await this.footprintRepository.countBy({
      user: String(userId),
      channel,
    })
    this.counts.remember(key, count)
    return count
  }
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}
