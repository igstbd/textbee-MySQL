import { BadRequestException, Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { randomBytes } from 'crypto'
import { DataSource, In, Repository } from 'typeorm'
import { NotificationContextLoader } from './context-loader'
import { referencedAttributes } from './rules/condition-evaluator'
import {
  Candidate,
  selectNotifications,
  ServedNotification,
} from './rules/notification-ranker'
import {
  DashboardNotificationEntity,
  NotificationSettingsEntity,
  NotificationStateEntity,
} from '../database/entities/notification.entity'

export type NotificationEventType = 'impression' | 'click' | 'dismiss'

export interface NotificationEventInput {
  notificationId: string
  variantId?: string
  type: NotificationEventType
}

export interface FeedResponse {
  engineEnabled: boolean
  settings: {
    maxTilesAtOnce: number
    maxModalsPerLoad: number
  } | null
  notifications: ServedNotification[]
}

const CANDIDATE_CACHE_MS = 60_000
const MAX_EVENTS_PER_REQUEST = 20
const SAFE_VARIANT_ID = /^[A-Za-z0-9_-]{1,40}$/
const OBJECT_ID = /^[0-9a-f]{24}$/i

type FeedUser = {
  _id: string | { toString(): string }
  name?: string
  email?: string
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name)
  private candidateCache: { loadedAt: number; candidates: Candidate[] } | null =
    null

  constructor(
    @InjectRepository(DashboardNotificationEntity)
    private readonly notificationRepository: Repository<DashboardNotificationEntity>,
    @InjectRepository(NotificationStateEntity)
    private readonly stateRepository: Repository<NotificationStateEntity>,
    @InjectRepository(NotificationSettingsEntity)
    private readonly settingsRepository: Repository<NotificationSettingsEntity>,
    private readonly dataSource: DataSource,
    private readonly contextLoader: NotificationContextLoader,
  ) {}

  async getSettings(): Promise<NotificationSettingsEntity> {
    let existing = await this.settingsRepository.findOneBy({ scope: 'default' })
    if (existing) return existing

    await this.dataSource.query(
      `INSERT IGNORE INTO dashboard_notification_settings
         (scope, engine_enabled, engine_enabled_for_user_ids, global_enabled,
          max_tiles_at_once, max_modals_per_load, modal_min_interval_hours,
          system_bypasses_cap, latest_app_version_code)
       VALUES ('default', 0, JSON_ARRAY(), 1, 2, 1, 24, 1, 20)`,
    )
    existing = await this.settingsRepository.findOneBy({ scope: 'default' })
    if (!existing) throw new Error('Failed to initialize notification settings')
    return existing
  }

  private engineEnabledFor(
    settings: NotificationSettingsEntity,
    userId: string,
  ) {
    if (settings.engineEnabled) return true
    return (settings.engineEnabledForUserIds || []).includes(userId)
  }

  private async loadCandidates(): Promise<Candidate[]> {
    const now = Date.now()
    if (
      this.candidateCache &&
      now - this.candidateCache.loadedAt < CANDIDATE_CACHE_MS
    ) {
      return this.candidateCache.candidates
    }

    const records = await this.notificationRepository.findBy({
      status: 'active',
    })
    const candidates: Candidate[] = records.map(
      (record) =>
        ({
          id: record.id,
          key: record.key,
          kind: record.kind as any,
          placement: record.placement as any,
          tone: record.tone as any,
          renderer: record.renderer,
          priority: record.priority,
          weight: record.weight,
          group: record.group ?? null,
          audience: record.audience ?? null,
          schedule: record.schedule ?? null,
          dismiss: record.dismiss ?? null,
          frequency: record.frequency ?? null,
          variants: record.variants ?? [],
          stats: record.stats ?? null,
          createdAt: record.createdAt ?? null,
        }) as Candidate,
    )

    this.candidateCache = { loadedAt: now, candidates }
    return candidates
  }

  clearCandidateCache(): void {
    this.candidateCache = null
  }

  async getFeed(user: FeedUser, now = new Date()): Promise<FeedResponse> {
    const settings = await this.getSettings()
    const userId = String(user._id)

    if (!this.engineEnabledFor(settings, userId)) {
      return { engineEnabled: false, settings: null, notifications: [] }
    }
    if (!settings.globalEnabled) {
      return {
        engineEnabled: true,
        settings: {
          maxTilesAtOnce: settings.maxTilesAtOnce,
          maxModalsPerLoad: settings.maxModalsPerLoad,
        },
        notifications: [],
      }
    }

    const candidates = await this.loadCandidates()
    if (!candidates.length) {
      return {
        engineEnabled: true,
        settings: {
          maxTilesAtOnce: settings.maxTilesAtOnce,
          maxModalsPerLoad: settings.maxModalsPerLoad,
        },
        notifications: [],
      }
    }

    const referenced = new Set<string>()
    for (const candidate of candidates) {
      for (const key of referencedAttributes(candidate.audience as any)) {
        referenced.add(key)
      }
    }

    const [context, states] = await Promise.all([
      this.contextLoader.build({
        user: user as any,
        settings,
        now,
        referenced,
      }),
      this.stateRepository.findBy({
        user: userId,
        notification: In(candidates.map((candidate) => candidate.id)),
      }),
    ])

    const { served } = selectNotifications({
      candidates,
      states: states.map((state) => ({
        notificationId: state.notification,
        impressions: state.impressions,
        lastSeenAt: state.lastSeenAt,
        clickedAt: state.clickedAt,
        dismissedAt: state.dismissedAt,
        snoozedUntil: state.snoozedUntil,
      })),
      settings: {
        maxTilesAtOnce: settings.maxTilesAtOnce,
        maxModalsPerLoad: settings.maxModalsPerLoad,
        systemBypassesCap: settings.systemBypassesCap,
      },
      baseContext: context,
      now,
      seed: `${userId}:${now.toISOString().slice(0, 10)}`,
      tokens: {
        'user.id': userId,
        'user.name': user.name,
        'user.email': user.email,
      },
    })

    return {
      engineEnabled: true,
      settings: {
        maxTilesAtOnce: settings.maxTilesAtOnce,
        maxModalsPerLoad: settings.maxModalsPerLoad,
      },
      notifications: served,
    }
  }

  async recordEvents(
    user: FeedUser,
    events: NotificationEventInput[],
  ): Promise<{ recorded: number }> {
    if (!Array.isArray(events) || !events.length) return { recorded: 0 }
    if (events.length > MAX_EVENTS_PER_REQUEST) {
      throw new BadRequestException(
        `At most ${MAX_EVENTS_PER_REQUEST} events per request.`,
      )
    }

    const byId = new Map<string, NotificationEventInput[]>()
    for (const event of events) {
      if (!OBJECT_ID.test(String(event?.notificationId))) continue
      if (!['impression', 'click', 'dismiss'].includes(event?.type)) continue
      const id = String(event.notificationId).toLowerCase()
      byId.set(id, [...(byId.get(id) ?? []), event])
    }
    if (!byId.size) return { recorded: 0 }

    const known = await this.notificationRepository.find({
      where: { id: In([...byId.keys()]) },
      select: { id: true, dismiss: true },
    })
    const knownById = new Map(known.map((record) => [record.id, record]))
    const now = new Date()
    const userId = String(user._id)
    let recorded = 0

    for (const [id, group] of byId) {
      const notification = knownById.get(id)
      if (!notification) continue

      let impressions = 0
      const state: Record<string, Date | string | null> = {
        firstSeenAt: now,
        lastSeenAt: null,
        clickedAt: null,
        dismissedAt: null,
        snoozedUntil: null,
        lastVariantId: null,
      }
      const stats = new Map<string, number>()
      let acceptedInGroup = false
      for (const event of group) {
        const variantId =
          event.variantId && SAFE_VARIANT_ID.test(event.variantId)
            ? event.variantId
            : undefined
        let accepted = true
        if (event.type === 'impression') {
          impressions += 1
          state.lastSeenAt = now
          if (variantId) state.lastVariantId = variantId
          stats.set('impressions', (stats.get('impressions') ?? 0) + 1)
          if (variantId) {
            const key = `byVariant.${variantId}.impressions`
            stats.set(key, (stats.get(key) ?? 0) + 1)
          }
        } else if (event.type === 'click') {
          state.clickedAt = now
          stats.set('clicks', (stats.get('clicks') ?? 0) + 1)
          if (variantId) {
            const key = `byVariant.${variantId}.clicks`
            stats.set(key, (stats.get(key) ?? 0) + 1)
          }
        } else if ((notification.dismiss as any)?.enabled === true) {
          state.dismissedAt = now
          const snoozedUntil = this.snoozeUntil(
            notification.dismiss as any,
            now,
          )
          if (snoozedUntil) state.snoozedUntil = snoozedUntil
          stats.set('dismisses', (stats.get('dismisses') ?? 0) + 1)
          if (variantId) {
            const key = `byVariant.${variantId}.dismisses`
            stats.set(key, (stats.get(key) ?? 0) + 1)
          }
        } else {
          accepted = false
        }
        if (accepted) {
          recorded += 1
          acceptedInGroup = true
        }
      }

      if (!acceptedInGroup) continue
      if (impressions || state.clickedAt || state.dismissedAt) {
        await this.upsertState(userId, id, impressions, state)
      }
      if (stats.size) await this.incrementStats(id, stats)
    }

    return { recorded }
  }

  private async upsertState(
    userId: string,
    notificationId: string,
    impressions: number,
    fields: Record<string, Date | string | null>,
  ) {
    await this.dataSource.query(
      `INSERT INTO dashboard_notification_states
         (id, user_id, notification_id, impressions, first_seen_at,
          last_seen_at, clicked_at, dismissed_at, snoozed_until, last_variant_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         impressions = impressions + VALUES(impressions),
         first_seen_at = COALESCE(first_seen_at, VALUES(first_seen_at)),
         last_seen_at = COALESCE(VALUES(last_seen_at), last_seen_at),
         clicked_at = COALESCE(VALUES(clicked_at), clicked_at),
         dismissed_at = COALESCE(VALUES(dismissed_at), dismissed_at),
         snoozed_until = COALESCE(VALUES(snoozed_until), snoozed_until),
         last_variant_id = COALESCE(VALUES(last_variant_id), last_variant_id)`,
      [
        randomBytes(12).toString('hex'),
        userId,
        notificationId,
        impressions,
        fields.firstSeenAt,
        fields.lastSeenAt,
        fields.clickedAt,
        fields.dismissedAt,
        fields.snoozedUntil,
        fields.lastVariantId,
      ],
    )
  }

  private async incrementStats(id: string, increments: Map<string, number>) {
    const expressions: string[] = []
    const params: number[] = []
    for (const [key, increment] of increments) {
      const path = key.startsWith('byVariant.')
        ? `$.byVariant."${key.split('.')[1]}".${key.split('.')[2]}`
        : `$.${key}`
      const existing = `COALESCE(CAST(JSON_UNQUOTE(JSON_EXTRACT(COALESCE(stats, JSON_OBJECT()), '${path}')) AS UNSIGNED), 0)`
      expressions.push(`'${path}', ${existing} + ?`)
      params.push(increment)
    }
    await this.dataSource.query(
      `UPDATE dashboard_notifications
          SET stats = JSON_SET(COALESCE(stats, JSON_OBJECT()), ${expressions.join(', ')})
        WHERE id = ?`,
      [...params, id],
    )
  }

  private snoozeUntil(
    rule: { mode?: string; snoozeHours?: number } | undefined | null,
    now: Date,
    requestedHours?: number,
  ): Date | null {
    if ((rule?.mode ?? 'permanent') !== 'snooze') return null
    const hours =
      typeof requestedHours === 'number' && Number.isFinite(requestedHours)
        ? Math.min(Math.max(requestedHours, 1), 24 * 365)
        : rule?.snoozeHours
    if (!hours) return null
    return new Date(now.getTime() + hours * 60 * 60 * 1000)
  }

  async dismiss(
    user: FeedUser,
    notificationId: string,
    snoozeHours?: number,
  ): Promise<{ success: true }> {
    if (!OBJECT_ID.test(notificationId)) {
      throw new BadRequestException('Unknown notification.')
    }
    notificationId = notificationId.toLowerCase()

    const notification = await this.notificationRepository.findOneBy({
      id: notificationId,
    })
    if (!notification) throw new BadRequestException('Unknown notification.')
    if ((notification.dismiss as any)?.enabled !== true) {
      throw new BadRequestException('That notification cannot be dismissed.')
    }

    const now = new Date()
    const state: Record<string, Date | string | null> = {
      firstSeenAt: now,
      lastSeenAt: null,
      clickedAt: null,
      dismissedAt: now,
      snoozedUntil: this.snoozeUntil(
        notification.dismiss as any,
        now,
        snoozeHours,
      ),
      lastVariantId: null,
    }
    await this.upsertState(String(user._id), notificationId, 0, state)
    await this.incrementStats(notificationId, new Map([['dismisses', 1]]))
    return { success: true }
  }
}
