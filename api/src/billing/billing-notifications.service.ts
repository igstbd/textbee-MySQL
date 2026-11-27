import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { BackgroundQueueService } from '../database/background-queue.service'
import { createDatabaseId } from '../database/id'
import { BillingNotificationEntity } from './billing.entity'
import { BillingNotificationType } from './billing-notification-type'
import { USAGE_EMAIL_LIMITS } from './usage-emails'

type NotifyOnceInput = {
  userId: string
  type: BillingNotificationType
  title: string
  message: string
  meta?: Record<string, any>
  emailKey?: string | null
  recordHit?: boolean
}

export { BillingNotificationType }

const HOUR_MS = 60 * 60 * 1000
const HIT_WRITE_INTERVAL_MS = 60 * 1000
export const NOTICE_REFRESH_MS = HOUR_MS
export const FAILED_EMAIL_RETRY_MS = HOUR_MS

export const noticePeriodStart = (
  meta?: Record<string, any>,
): Date | undefined => {
  const start = meta?.monthlyPeriodStart
    ? new Date(meta.monthlyPeriodStart)
    : undefined
  return start && !Number.isNaN(start.getTime()) ? start : undefined
}

export const emailAttemptCovers = (
  doc: Pick<
    BillingNotificationEntity,
    'lastEmailKey' | 'lastEmailAttemptAt' | 'lastEmailResult'
  > | null,
  emailKey: string,
  now: Date,
  periodStart?: Date,
): boolean => {
  if (!doc?.lastEmailAttemptAt || doc.lastEmailKey !== emailKey) return false
  const attemptAt = new Date(doc.lastEmailAttemptAt).getTime()
  const limit = USAGE_EMAIL_LIMITS[emailKey]
  if (doc.lastEmailResult !== 'failed' && limit?.perPeriod && periodStart) {
    return attemptAt >= periodStart.getTime()
  }
  const wait =
    doc.lastEmailResult === 'failed'
      ? FAILED_EMAIL_RETRY_MS
      : (limit?.windowMs ?? HOUR_MS)
  return now.getTime() - attemptAt < wait
}

@Injectable()
export class BillingNotificationsService {
  constructor(
    @InjectRepository(BillingNotificationEntity)
    private readonly notificationRepository: Repository<BillingNotificationEntity>,
    private readonly billingQueue: BackgroundQueueService,
  ) {}

  async notifyOnce({
    userId,
    type,
    title,
    message,
    meta = {},
    emailKey = null,
    recordHit = false,
  }: NotifyOnceInput) {
    const user = String(userId)
    const now = new Date()
    let existing = await this.notificationRepository.findOneBy({ user, type })

    const refresh =
      !existing?.updatedAt ||
      existing.title !== title ||
      existing.message !== message ||
      now.getTime() - new Date(existing.updatedAt).getTime() >=
        NOTICE_REFRESH_MS
    const day = now.toISOString().slice(0, 10)
    const hit =
      recordHit &&
      !(
        existing?.hitDays?.includes(day) &&
        existing.lastHitAt &&
        now.getTime() - new Date(existing.lastHitAt).getTime() <
          HIT_WRITE_INTERVAL_MS
      )

    if (!existing || refresh || hit) {
      const hitDays = new Set(existing?.hitDays ?? [])
      if (hit) hitDays.add(day)
      existing = await this.notificationRepository.save({
        ...(existing ?? {
          _id: createDatabaseId(),
          user,
          type,
          isDismissed: false,
          sentEmailCount: 0,
          meta,
        }),
        ...(refresh && { title, message, meta }),
        ...(hit && { hitDays: [...hitDays], lastHitAt: now }),
      })
    }

    if (
      !emailKey ||
      !existing ||
      emailAttemptCovers(existing, emailKey, now, noticePeriodStart(meta))
    ) {
      return existing
    }

    await this.billingQueue.enqueue(
      'billing-notifications',
      'send',
      {
        notificationId: existing._id,
        userId: existing.user,
        type: existing.type,
        title: existing.title,
        message: existing.message,
        meta,
        createdAt: existing.createdAt,
        sendEmail: true,
        emailKey,
      },
      {
        delayMs: 30000,
        attempts: 3,
        jobId: `${existing._id}:${emailKey}:${existing.lastEmailAttemptAt?.getTime() ?? 0}`,
        backoffMs: 2000,
      },
    )

    return existing
  }

  async listForUser(userId: string, { limit = 50 } = {}) {
    return this.notificationRepository.find({
      where: { user: String(userId) },
      order: { createdAt: 'DESC' },
      take: limit,
    })
  }
}
