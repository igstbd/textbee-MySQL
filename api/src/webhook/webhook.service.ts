import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, In, Repository } from 'typeorm'
import { WebhookEvent } from './webhook-event.enum'
import axios from 'axios'
import * as http from 'http'
import * as https from 'https'
import { lookup as dnsLookup } from 'dns'
import { BlockList, isIP, LookupFunction } from 'net'
import { Cron } from '@nestjs/schedule'
import * as crypto from 'crypto'
import {
  WebhookNotificationEntity,
  WebhookSubscriptionEntity,
} from './webhook.entity'
import { createDatabaseId, isDatabaseId } from '../database/id'
import { resolveSimUsedReport } from '../gateway/sim-report'
import { smsErrorFields } from '../gateway/sms-errors'
import { WebhookQueueService } from './queue/webhook-queue.service'
import { MailService } from '../mail/mail.service'
import { firstName } from '../mail/first-name'
import { skipReason } from '../mail/email-eligibility'
import { UsersService } from '../users/users.service'
import {
  BillingService,
  defaultWebhookLimit,
} from '../billing/billing.service'
import { MonitoredJob, pingJob } from '../common/job-monitor'

// Longer than the 60 second delivery timeout cap, so an attempt in flight keeps its claim.
const DELIVERY_CLAIM_MS = 5 * 60 * 1000

// Joined documents in delivery history carry fields this endpoint must not
// expose. Drop them from the response.
// The only device fields delivery history shows; nothing else of the device is joined
export const NOTIFICATION_DEVICE_FIELDS = {
  _id: 0,
  name: 1,
  brand: 1,
  model: 1,
} as const

const blockedAddresses = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  blockedAddresses.addSubnet(address, prefix, 'ipv4')
}
for (const [address, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fe80::', 10],
  ['fec0::', 10],
  ['fc00::', 7],
] as const) {
  blockedAddresses.addSubnet(address, prefix, 'ipv6')
}

/**
 * Endpoints can carry a token in the query or in userinfo, so the admin summary
 * only ever shows origin and path.
 */
export const redactDeliveryUrl = (deliveryUrl: string): string => {
  if (!deliveryUrl) {
    return ''
  }
  try {
    const url = new URL(deliveryUrl)
    return `${url.protocol}//${url.host}${url.pathname}`
  } catch {
    return '[unparseable url]'
  }
}

@Injectable()
export class WebhookService {
  constructor(
    @InjectRepository(WebhookSubscriptionEntity)
    private readonly webhookSubscriptionRepository: Repository<WebhookSubscriptionEntity>,
    @InjectRepository(WebhookNotificationEntity)
    private readonly webhookNotificationRepository: Repository<WebhookNotificationEntity>,
    private readonly dataSource: DataSource,
    private webhookQueueService: WebhookQueueService,
    private mailService: MailService,
    private usersService: UsersService,
    private billingService: BillingService,
  ) {}

  async findOne({ user, webhookId }) {
    const webhook = await this.webhookSubscriptionRepository.findOneBy({
      _id: String(webhookId),
      user: String(user._id),
      deletedAt: null,
    })

    if (!webhook) {
      throw new HttpException('Subscription not found', HttpStatus.NOT_FOUND)
    }
    return webhook
  }

  async findWebhooksForUser({ user }) {
    return this.webhookSubscriptionRepository.findBy({
      user: String(user._id),
      deletedAt: null,
    })
  }
  async findWebhookNotificationsForUser({
    user,
    page = 1,
    limit = 10,
    eventType,
    status,
    start,
    end,
    deviceId,
    webhookSubscriptionId,
  }: {
    user: any
    page?: number | string
    limit?: number | string
    eventType?: string
    status?: string
    start?: Date | string
    end?: Date | string
    deviceId?: string
    webhookSubscriptionId?: string
  }): Promise<{ data: any[]; meta: any }> {
    // History is shown for every webhook subscription the user owns, including
    // soft-deleted ones, so the historical record is preserved even after the
    // user removes a webhook.
    const userSubscriptions = await this.webhookSubscriptionRepository.findBy({
      user: String(user._id),
    })
    const userSubscriptionIds = userSubscriptions.map((subscription) => subscription._id)

    if (userSubscriptionIds.length === 0) {
      const limitNum = Math.max(1, Number.parseInt(limit?.toString() ?? '10') || 10)
      return {
        data: [],
        meta: {
          page: 1,
          limit: limitNum,
          total: 0,
          totalPages: 0,
        },
      }
    }

    let allowedSubscriptionIds = userSubscriptionIds
    if (webhookSubscriptionId) {
      if (!isDatabaseId(webhookSubscriptionId)) {
        throw new HttpException(
          'Invalid webhookSubscriptionId',
          HttpStatus.BAD_REQUEST,
        )
      }
      const requested = webhookSubscriptionId
      const owns = userSubscriptionIds.includes(requested)
      if (!owns) {
        throw new HttpException(
          'Subscription not found',
          HttpStatus.NOT_FOUND,
        )
      }
      allowedSubscriptionIds = [requested]
    }
    const query = this.webhookNotificationRepository
      .createQueryBuilder('notification')
      .where('notification.webhookSubscription IN (:...subscriptionIds)', {
        subscriptionIds: allowedSubscriptionIds,
      })

    if (eventType !== undefined && eventType !== '') {
      // Query strings can carry objects (eventType[$ne]=x); accept known event names only.
      if (
        typeof eventType !== 'string' ||
        !Object.values(WebhookEvent).includes(eventType as WebhookEvent)
      ) {
        throw new HttpException('Invalid eventType', HttpStatus.BAD_REQUEST)
      }
      query.andWhere('notification.event = :eventType', { eventType })
    }

    if (
      start &&
      end &&
      !Number.isNaN(new Date(start).getTime()) &&
      !Number.isNaN(new Date(end).getTime())
    ) {
      query.andWhere('notification.createdAt BETWEEN :start AND :end', {
        start: new Date(start),
        end: new Date(end),
      })
    }


    const pageNum = Math.max(1, Number.parseInt(page.toString()) || 1)
    const limitNum = Math.max(1, Number.parseInt(limit.toString()) || 10)
    const skip = (pageNum - 1) * limitNum

    if (status) {
      if (!['delivered', 'failed', 'retrying', 'pending'].includes(status)) {
        return {
          data: [],
          meta: { page: pageNum, limit: limitNum, total: 0, totalPages: 0 },
        }
      }
      if (status === 'delivered') {
        query.andWhere('notification.deliveredAt IS NOT NULL')
      } else {
        query.andWhere('notification.deliveredAt IS NULL')
        if (status === 'failed') {
          query.andWhere(
            '(notification.deliveryAttemptAbortedAt IS NOT NULL OR notification.deliveryAttemptCount >= 10)',
          )
        } else if (status === 'retrying') {
          query
            .andWhere('notification.deliveryAttemptAbortedAt IS NULL')
            .andWhere('notification.deliveryAttemptCount > 0')
            .andWhere('notification.deliveryAttemptCount < 10')
        } else {
          query
            .andWhere('notification.deliveryAttemptAbortedAt IS NULL')
            .andWhere('notification.deliveryAttemptCount = 0')
        }
      }
    }

    if (deviceId) {
      if (!isDatabaseId(deviceId)) {
        throw new HttpException(
          'Invalid deviceId',
          HttpStatus.BAD_REQUEST,
        )
      }

      query.andWhere(
        'JSON_UNQUOTE(JSON_EXTRACT(notification.payload, "$.deviceId")) = :deviceId',
        { deviceId },
      )
    }

    const [total, notifications] = await Promise.all([
      query.clone().getCount(),
      query
        .orderBy('notification.createdAt', 'DESC')
        .addOrderBy('notification._id', 'DESC')
        .skip(skip)
        .take(limitNum)
        .getMany(),
    ])
    const smsIds = notifications.map((notification) => notification.sms).filter(Boolean)
    const subscriptionIds = [
      ...new Set(notifications.map((notification) => notification.webhookSubscription)),
    ]
    const [smsRows, subscriptionRows] = await Promise.all([
      smsIds.length
        ? this.dataSource.query(
            'SELECT * FROM sms WHERE id IN (?)',
            [smsIds],
          )
        : [],
      subscriptionIds.length
        ? this.dataSource.query(
            'SELECT id, user_id, name, is_active, events, delivery_url, successful_delivery_count, delivery_failure_count, delivery_attempt_count, last_delivery_attempt_at, last_delivery_success_at, last_delivery_failure_at, last_enabled_at, notes, deleted_at, created_at, updated_at FROM webhook_subscriptions WHERE id IN (?)',
            [subscriptionIds],
          )
        : [],
    ])
    const smsById = new Map<string, Record<string, any>>(
      smsRows.map((row: any) => [
        String(row.id),
        this.normalizeDatabaseRow(row),
      ]),
    )
    const deviceIds = [...new Set(
      smsRows.map((row: any) => String(row.device_id ?? row.device)).filter(Boolean),
    )]
    const deviceRows = deviceIds.length
      ? await this.dataSource.query(
          'SELECT id, name, brand, model FROM devices WHERE id IN (?)',
          [deviceIds],
        )
      : []
    const deviceById = new Map<string, Record<string, any>>(
      deviceRows.map((row: any) => {
        const device = this.normalizeDatabaseRow(row)
        delete device._id
        return [String(row.id), device] as [string, Record<string, any>]
      }),
    )
    const subscriptionById = new Map<string, Record<string, any>>(
      subscriptionRows.map((row: any) => [
        String(row.id),
        this.normalizeDatabaseRow(row),
      ]),
    )
    const data = notifications.map((notification) => {
      const smsData = notification.sms ? smsById.get(notification.sms) : undefined
      if (smsData?.deviceId && !smsData.device) {
        smsData.device = smsData.deviceId
      }
      if (smsData?.smsBatchId && !smsData.smsBatch) {
        smsData.smsBatch = smsData.smsBatchId
      }
      const rawDeviceId = smsData?.device
      const deviceData = rawDeviceId ? deviceById.get(String(rawDeviceId)) : undefined
      const computedStatus = notification.deliveredAt
        ? 'delivered'
        : notification.deliveryAttemptAbortedAt || notification.deliveryAttemptCount >= 10
          ? 'failed'
          : notification.deliveryAttemptCount > 0
            ? 'retrying'
            : 'pending'
      return {
        ...notification,
        computedStatus,
        ...(smsData && { smsData: { ...smsData, ...(deviceData && { deviceData }) } }),
        ...(subscriptionById.has(notification.webhookSubscription) && {
          webhookSubscriptionData: subscriptionById.get(notification.webhookSubscription),
        }),
      }
    })

    const totalPages = Math.ceil(total / limitNum)

    return {
      data,
      meta: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages,
      },
    }
  }
  async create({ user, createWebhookDto }) {
    const { name, events, deliveryUrl, signingSecret } = createWebhookDto

    this.validateDeliveryUrl(deliveryUrl)

    // validate signing secret
    if (!signingSecret || signingSecret.length < 20) {
      throw new HttpException('Invalid signing secret', HttpStatus.BAD_REQUEST)
    }

    if (!Array.isArray(events) || events.length === 0) {
      throw new HttpException(
        'Choose atleast one event to receive',
        HttpStatus.BAD_REQUEST,
      )
    }

    if (!events.every((event) => Object.values(WebhookEvent).includes(event))) {
      throw new HttpException('Invalid event type', HttpStatus.BAD_REQUEST)
    }

    const webhookLimit = await this.getWebhookLimit(user._id)
    if (webhookLimit !== -1) {
      const existingCount = await this.webhookSubscriptionRepository.countBy({
        user: String(user._id),
        deletedAt: null,
      })
      if (existingCount >= webhookLimit) {
        throw new HttpException(
          {
            message: `Your plan allows up to ${webhookLimit} webhook subscription${webhookLimit === 1 ? '' : 's'} and you have ${existingCount}. Delete one, upgrade your plan, or contact support@textbee.dev for a higher limit.`,
            hasReachedLimit: true,
            webhookLimit,
            webhookCount: existingCount,
          },
          HttpStatus.BAD_REQUEST,
        )
      }
    }

    // TODO: Encrypt signing secret
    // const webhookSignatureKey = process.env.WEBHOOK_SIGNATURE_KEY
    // const encryptedSigningSecret = encrypt(signingSecret, webhookSignatureKey)

    const webhookSubscription = await this.webhookSubscriptionRepository.save({
      _id: createDatabaseId(),
      user: String(user._id),
      name: this.normalizeName(name),
      events,
      deliveryUrl,
      signingSecret,
      isActive: true,
      successfulDeliveryCount: 0,
      deliveryFailureCount: 0,
      deliveryAttemptCount: 0,
      notes: [],
    })

    return webhookSubscription
  }

  async update({ user, webhookId, updateWebhookDto }) {
    const webhookSubscription = await this.webhookSubscriptionRepository.findOneBy({
      _id: String(webhookId),
      user: String(user._id),
      deletedAt: null,
    })

    if (!webhookSubscription) {
      throw new HttpException('Subscription not found', HttpStatus.NOT_FOUND)
    }

    if (updateWebhookDto.hasOwnProperty('isActive')) {
      const nextIsActive = updateWebhookDto.isActive
      const wasActive = webhookSubscription.isActive
      webhookSubscription.isActive = updateWebhookDto.isActive

      // If the user is re-enabling an auto-disabled webhook, give it a grace
      // window so the next cron run doesn't immediately disable it again based
      // on historical failures still in the lookback window.
      if (wasActive === false && nextIsActive === true) {
        webhookSubscription.lastEnabledAt = new Date()
      }
    }

    if (updateWebhookDto.hasOwnProperty('name')) {
      webhookSubscription.name = this.normalizeName(updateWebhookDto.name)
    }

    if (updateWebhookDto.hasOwnProperty('deliveryUrl')) {
      this.validateDeliveryUrl(updateWebhookDto.deliveryUrl)
      webhookSubscription.deliveryUrl = updateWebhookDto.deliveryUrl
    }

    // if there is a valid uuid signing secret, update it
    if (
      updateWebhookDto.hasOwnProperty('signingSecret') &&
      updateWebhookDto.signingSecret.length < 20
    ) {
      throw new HttpException('Invalid signing secret', HttpStatus.BAD_REQUEST)
    } else if (updateWebhookDto.hasOwnProperty('signingSecret')) {
      webhookSubscription.signingSecret = updateWebhookDto.signingSecret
    }

    if (
      updateWebhookDto.hasOwnProperty('events') &&
      updateWebhookDto.events.length === 0
    ) {
      throw new HttpException(
        'Choose atleast one event to receive',
        HttpStatus.BAD_REQUEST,
      )
    } else if (updateWebhookDto.hasOwnProperty('events')) {
      if (
        !updateWebhookDto.events.every((event: string) =>
          Object.values(WebhookEvent).includes(event as WebhookEvent),
        )
      ) {
        throw new HttpException('Invalid event type', HttpStatus.BAD_REQUEST)
      }
      webhookSubscription.events = updateWebhookDto.events
    }
    await this.webhookSubscriptionRepository.save(webhookSubscription)

    return webhookSubscription
  }

  async remove({ user, webhookId }) {
    const result = await this.webhookSubscriptionRepository.update(
      { _id: String(webhookId), user: String(user._id), deletedAt: null },
      { deletedAt: new Date(), isActive: false },
    )

    if (!result.affected) {
      throw new HttpException('Subscription not found', HttpStatus.NOT_FOUND)
    }

    return { success: true }
  }

  private normalizeName(name?: string): string | undefined {
    if (typeof name !== 'string') return undefined
    const trimmed = name.trim()
    if (!trimmed) return undefined
    return trimmed.slice(0, 64)
  }

  private normalizeDatabaseRow(row: Record<string, any>): Record<string, any> {
    const result = Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
        value,
      ]),
    )
    if (row.id !== undefined) {
      result._id = String(row.id)
      delete result.id
    }
    return result
  }

  // Subscription override, then plan, then MAX_WEBHOOKS_PER_USER. -1 means
  // unlimited. If the lookup itself fails, ask the caller to retry instead of
  // applying a default that may be lower than the user's plan.
  private async getWebhookLimit(userId: string): Promise<number> {
    try {
      const limits = await this.billingService.getUserLimits(userId?.toString())
      return limits?.webhookLimit ?? defaultWebhookLimit()
    } catch (error) {
      console.error('getWebhookLimit: failed to load limits', error)
      throw new HttpException(
        'Could not check your webhook limit. Please try again.',
        HttpStatus.SERVICE_UNAVAILABLE,
      )
    }
  }

  private validateDeliveryUrl(deliveryUrl: string): void {
    let parsed: URL
    try {
      parsed = new URL(deliveryUrl)
    } catch (e) {
      throw new HttpException('Invalid delivery URL', HttpStatus.BAD_REQUEST)
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new HttpException(
        'Delivery URL must use http or https',
        HttpStatus.BAD_REQUEST,
      )
    }

    if (this.isPrivateOrLoopbackHost(parsed.hostname)) {
      throw new HttpException(
        'Delivery URL host is not allowed',
        HttpStatus.BAD_REQUEST,
      )
    }
  }

  private isPrivateOrLoopbackHost(rawHost: string): boolean {
    if (!rawHost) return true
    const host = rawHost.toLowerCase().replace(/^\[/, '').replace(/\]$/, '')

    // Allow the bypass to be opted out for local development / self-hosting.
    if (process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS === 'true') {
      return false
    }

    if (host === 'localhost' || host.endsWith('.localhost')) return true
    if (host === 'broadcasthost') return true

    return this.isBlockedIpAddress(host)
  }

  // Returns false for anything that is not an IP literal.
  private isBlockedIpAddress(rawIp: string): boolean {
    const ip = rawIp.toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
    const family = isIP(ip)
    if (family === 0) return false
    return blockedAddresses.check(ip, family === 6 ? 'ipv6' : 'ipv4')
  }

  // Checks every resolved address at connect time, including redirects.
  private readonly guardedLookup: LookupFunction = (
    hostname,
    options,
    callback,
  ) => {
    const cb = (typeof options === 'function' ? options : callback) as (
      ...args: any[]
    ) => void
    const opts = typeof options === 'object' && options ? options : {}

    dnsLookup(hostname, { ...opts, all: true }, (err, addresses) => {
      if (err) return cb(err)
      const list = Array.isArray(addresses) ? addresses : [addresses]
      if (process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS !== 'true') {
        for (const a of list) {
          if (this.isBlockedIpAddress(a.address)) {
            return cb(
              new Error('Delivery URL resolves to a disallowed address'),
            )
          }
        }
      }
      if (list.length === 0) return cb(new Error('Delivery URL did not resolve'))
      if (opts.all) return cb(null, list)
      cb(null, list[0].address, list[0].family)
    })
  }

  private readonly deliveryHttpAgent = new http.Agent({
    lookup: this.guardedLookup,
  })
  private readonly deliveryHttpsAgent = new https.Agent({
    lookup: this.guardedLookup,
  })

  async deliverNotification({ sms, user, event }) {
    if (!Object.values(WebhookEvent).includes(event)) {
      throw new HttpException('Invalid event type', HttpStatus.BAD_REQUEST)
    }

    const webhookSubscriptions = await this.webhookSubscriptionRepository
      .createQueryBuilder('subscription')
      .where('subscription.user = :user', { user: String(user._id) })
      .andWhere('subscription.isActive = 1')
      .andWhere('subscription.deletedAt IS NULL')
      .andWhere(
        'JSON_CONTAINS(subscription.events, JSON_QUOTE(:event)) = 1',
        { event },
      )
      .getMany()

    if (webhookSubscriptions.length === 0) {
      return
    }

    // A repeated status report must not notify the same endpoint twice.
    // UNKNOWN_STATE covers several different statuses, so each one still goes out.
    const alreadyNotified = new Set(
      event === WebhookEvent.UNKNOWN_STATE
        ? []
        : await this.webhookNotificationRepository
            .createQueryBuilder('notification')
            .select('DISTINCT notification.webhookSubscription', 'subscriptionId')
            .where('notification.sms = :sms', { sms: String(sms._id) })
            .andWhere('notification.event = :event', { event })
            .andWhere(
              'notification.webhookSubscription IN (:...subscriptionIds)',
              { subscriptionIds: webhookSubscriptions.map((s) => s._id) },
            )
            .andWhere('notification.deliveryAttemptAbortedAt IS NULL')
            .getRawMany()
            .then((rows) => rows.map((row) => String(row.subscriptionId))),
    )
    const pending = webhookSubscriptions.filter(
      (subscription) => !alreadyNotified.has(String(subscription._id)),
    )

    // Fan out: one notification + one queue job per matching subscription.
    // Use allSettled so a single failed enqueue does not block the others.
    const results = await Promise.allSettled(
      pending.map((subscription) =>
        this.createAndEnqueueNotification({ subscription, sms, event }),
      ),
    )

    for (const result of results) {
      if (result.status === 'rejected') {
        console.log(
          `Failed to fan-out webhook notification for user ${user._id}, event ${event}:`,
          result.reason,
        )
      }
    }
  }

  private async createAndEnqueueNotification({
    subscription,
    sms,
    event,
  }: {
    subscription: WebhookSubscriptionEntity
    sms: any
    event: WebhookEvent
  }) {
    const idempotencyKey = crypto.randomUUID()
    const deliveryUrlSnapshot = subscription.deliveryUrl

    let payload: Record<string, any> = {
      smsId: sms._id,
      message: sms.message,
      deviceId: sms.device,
      webhookSubscriptionId: subscription._id,
      webhookEvent: event,
      idempotencyKey,
    }

    switch (event) {
      case WebhookEvent.MESSAGE_RECEIVED:
        payload = {
          ...payload,
          sender: sms.sender,
          receivedAt: sms.receivedAt,
        }
        break

      case WebhookEvent.MESSAGE_DELIVERED:
        payload = {
          ...payload,
          smsBatchId: sms.smsBatch,
          status: sms.status,
          recipient: sms.recipient,
          sentAt: sms.sentAt,
          deliveredAt: sms.deliveredAt,
        }
        break

      case WebhookEvent.MESSAGE_SENT:
        payload = {
          ...payload,
          smsBatchId: sms.smsBatch,
          status: sms.status,
          recipient: sms.recipient,
          sentAt: sms.sentAt,
        }
        break

      case WebhookEvent.MESSAGE_FAILED: {
        // Same text as the API returns; the stored text stays as it was
        const { errorMessage, errorName, deviceMessage, docsUrl } =
          smsErrorFields(sms)
        payload = {
          ...payload,
          smsBatchId: sms.smsBatch,
          status: sms.status,
          recipient: sms.recipient,
          errorCode: sms.errorCode,
          errorMessage: errorMessage ?? sms.errorMessage,
          ...(errorName && { errorName }),
          ...(deviceMessage && { deviceMessage }),
          ...(docsUrl && { docsUrl }),
          failedAt: sms.failedAt,
        }
        break
      }

      case WebhookEvent.UNKNOWN_STATE:
        payload = {
          ...payload,
          smsBatchId: sms.smsBatch,
          status: sms.status,
          recipient: sms.recipient,
        }
        break
    }

    // Absent until the phone reports it, so older apps keep the old payload
    const simUsed = resolveSimUsedReport({ simUsed: sms.simUsed })
    if (simUsed) {
      payload.simUsed = simUsed
    }

    const webhookNotification = await this.webhookNotificationRepository.save({
      _id: createDatabaseId(),
      webhookSubscription: subscription._id,
      event,
      payload,
      sms: String(sms._id),
      idempotencyKey,
      deliveryUrl: deliveryUrlSnapshot,
      deliveryAttemptCount: 0,
    })

    try {
      await this.webhookQueueService.addWebhookDeliveryJob(
        webhookNotification._id.toString(),
      )
    } catch (error) {
      // Due now, so the retry cron picks it up instead of it staying pending forever.
      await this.webhookNotificationRepository
        .update(
          { _id: webhookNotification._id },
          { nextDeliveryAttemptAt: new Date() },
        )
        .catch(() => undefined)
      throw error
    }
  }

  async attemptWebhookDelivery(notificationId: string) {
    const now = new Date()
    // Claims the notification so a duplicate or stale job cannot send it again.
    const claim = await this.webhookNotificationRepository
      .createQueryBuilder()
      .update()
      .set({ nextDeliveryAttemptAt: new Date(now.getTime() + DELIVERY_CLAIM_MS) })
      .where(
        'id = :id AND delivered_at IS NULL AND delivery_attempt_aborted_at IS NULL',
        { id: notificationId },
      )
      .andWhere(
        '(next_delivery_attempt_at IS NULL OR next_delivery_attempt_at <= :now)',
        { now },
      )
      .execute()
    const webhookNotification = claim.affected
      ? await this.webhookNotificationRepository.findOneBy({ _id: notificationId })
      : null

    if (!webhookNotification) {
      console.log(
        `Webhook notification ${notificationId} is missing, delivered, aborted, or not due, skipping`,
      )
      return
    }

    const webhookSubscriptionId = webhookNotification.webhookSubscription
    const webhookSubscription = await this.webhookSubscriptionRepository.findOneBy({
      _id: webhookSubscriptionId,
    })

    if (!webhookSubscription) {
      webhookNotification.deliveryAttemptAbortedAt = now
      await this.webhookNotificationRepository.save(webhookNotification)
      console.log(`Webhook subscription not found for ${webhookSubscriptionId}`)
      return
    }

    if (!webhookSubscription.isActive || webhookSubscription.deletedAt) {
      webhookNotification.deliveryAttemptAbortedAt = now
      await this.webhookNotificationRepository.save(webhookNotification)
      console.log(
        `Webhook subscription is not deliverable for ${webhookNotification._id} (active=${webhookSubscription.isActive}, deleted=${!!webhookSubscription.deletedAt}), aborting delivery`,
      )
      return
    }

    const deliveryUrl = webhookSubscription?.deliveryUrl
    const signingSecret = webhookSubscription?.signingSecret

    // Sign and send the same string so the signed bytes match the body.
    const body = JSON.stringify(webhookNotification.payload)
    const signature = crypto
      .createHmac('sha256', signingSecret)
      .update(body)
      .digest('hex')
    // Fresh per attempt, so a retry carries a new timestamp.
    const timestamp = Math.floor(Date.now() / 1000).toString()
    const timestampedSignature = crypto
      .createHmac('sha256', signingSecret)
      .update(`${timestamp}.${body}`)
      .digest('hex')

    let httpStatusCode: number | undefined
    let responseBody: string | undefined
    let errorType: 'retryable' | 'non-retryable' | undefined

    const deliveryTimeoutMs = Math.min(
      60000,
      Math.max(10000, parseInt(process.env.WEBHOOK_DELIVERY_TIMEOUT_MS ?? '30000', 10) || 30000),
    )

    try {
      // IP-literal hosts skip the agent lookup, so re-check them here.
      this.validateDeliveryUrl(deliveryUrl)

      const response = await axios.post(deliveryUrl, body, {
        headers: {
          'Content-Type': 'application/json',
          'X-Signature': signature,
          'X-Textbee-Timestamp': timestamp,
          'X-Textbee-Signature': `t=${timestamp},v1=${timestampedSignature}`,
        },
        // Send the signed string as is, without re-serializing it.
        transformRequest: [(data) => data],
        timeout: deliveryTimeoutMs,
        maxRedirects: 5,
        // Redirects to IP literals skip the agent lookup, so check each hop here.
        beforeRedirect: (options: { hostname?: string }) => {
          if (this.isPrivateOrLoopbackHost(options.hostname ?? '')) {
            throw new Error('Delivery redirect points to a disallowed host')
          }
        },
        proxy: false,
        httpAgent: this.deliveryHttpAgent,
        httpsAgent: this.deliveryHttpsAgent,
      })

      httpStatusCode = response.status
      responseBody = typeof response.data === 'string' 
        ? response.data.substring(0, 1000)
        : JSON.stringify(response.data).substring(0, 1000)

      webhookNotification.deliveryAttemptCount += 1
      webhookNotification.lastDeliveryAttemptAt = now
      webhookNotification.nextDeliveryAttemptAt = this.getNextDeliveryAttemptAt(
        webhookNotification.deliveryAttemptCount,
      )
      webhookNotification.deliveredAt = now
      webhookNotification.httpStatusCode = httpStatusCode
      webhookNotification.responseBody = responseBody
      await this.webhookNotificationRepository.save(webhookNotification)

      await this.webhookSubscriptionRepository
        .createQueryBuilder()
        .update()
        .set({
          successfulDeliveryCount: () => 'successful_delivery_count + 1',
          deliveryAttemptCount: () => 'delivery_attempt_count + 1',
          lastDeliverySuccessAt: now,
        })
        .where('id = :id', { id: webhookSubscription._id })
        .execute()
    } catch (e) {
      // Classify error type
      if (e.response?.status) {
        httpStatusCode = e.response.status
        responseBody = typeof e.response.data === 'string'
          ? e.response.data.substring(0, 1000)
          : JSON.stringify(e.response.data || {}).substring(0, 1000)

        // 3xx (redirect not followed) and 4xx are non-retryable, 5xx are retryable
        if (e.response.status < 500) {
          errorType = 'non-retryable'
        } else {
          errorType = 'retryable'
        }
      } else {
        // Network/timeout errors are retryable
        errorType = 'retryable'
        responseBody = e.message?.substring(0, 1000)
      }

      webhookNotification.deliveryAttemptCount += 1
      webhookNotification.lastDeliveryAttemptAt = now
      webhookNotification.httpStatusCode = httpStatusCode
      webhookNotification.responseBody = responseBody
      webhookNotification.errorType = errorType

      // For 4xx errors, mark as abandoned after 3rd attempt
      if (errorType === 'non-retryable' && webhookNotification.deliveryAttemptCount >= 3) {
        webhookNotification.deliveryAttemptAbortedAt = now
        webhookNotification.nextDeliveryAttemptAt = undefined
      } else if (webhookNotification.deliveryAttemptCount < 10) {
        // Retryable errors, and 4xx before the 3rd attempt, schedule the next attempt
        webhookNotification.nextDeliveryAttemptAt = this.getNextDeliveryAttemptAt(
          webhookNotification.deliveryAttemptCount,
        )
      } else {
        // Max attempts reached
        webhookNotification.deliveryAttemptAbortedAt = now
        webhookNotification.nextDeliveryAttemptAt = undefined
      }

      await this.webhookNotificationRepository.save(webhookNotification)

      await this.webhookSubscriptionRepository
        .createQueryBuilder()
        .update()
        .set({
          deliveryFailureCount: () => 'delivery_failure_count + 1',
          deliveryAttemptCount: () => 'delivery_attempt_count + 1',
          lastDeliveryFailureAt: now,
        })
        .where('id = :id', { id: webhookSubscription._id })
        .execute()

      console.log(
        `Failed to deliver webhook notification: ID ${webhookNotification._id}, status code: ${httpStatusCode}, error type: ${errorType}, message: ${e.message}`,
      )
    }
  }

  private getNextDeliveryAttemptAt(deliveryAttemptCount: number): Date {
    // Delays in minutes after a failed delivery attempt
    const delaySequence = [
      3, // 3 minutes
      5, // 5 minutes
      30, // 30 minutes
      60, // 1 hour
      360, // 6 hours
      1440, // 1 day
      4320, // 3 days
      10080, // 7 days
      43200, // 30 days
    ]

    // Get the delay in minutes (use last value if attempt count exceeds sequence length)
    const delayInMinutes =
      delaySequence[
        Math.min(deliveryAttemptCount - 1, delaySequence.length - 1)
      ] || delaySequence[delaySequence.length - 1]

    // Convert minutes to milliseconds and add to current time
    return new Date(Date.now() + delayInMinutes * 60 * 1000)
  }

  // Check for notifications that need to be delivered every 5 minutes
  @Cron('0 */5 * * * *')
  async checkForNotificationsToDeliver() {
    try {
      await this.queueDueNotifications()
      pingJob(MonitoredJob.webhookRetrySweep)
    } catch (error) {
      console.error('Webhook retry sweep failed:', error)
    }
  }

  private async queueDueNotifications() {
    const now = new Date()
    const fiveMinutesAgo = new Date(now.getTime() - 5 * 60 * 1000)
    const oneMonthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

    // Mark notifications older than one month as aborted so they are no longer retried
    await this.webhookNotificationRepository
      .createQueryBuilder()
      .update()
      .set({ deliveryAttemptAbortedAt: now })
      .where('next_delivery_attempt_at <= :due AND created_at < :monthAgo', {
        due: fiveMinutesAgo,
        monthAgo: oneMonthAgo,
      })
      .andWhere('delivered_at IS NULL AND delivery_attempt_count < 10')
      .andWhere('delivery_attempt_aborted_at IS NULL')
      .execute()

    const notifications = await this.webhookNotificationRepository
      .createQueryBuilder('notification')
      .where('notification.nextDeliveryAttemptAt <= :due', {
        due: fiveMinutesAgo,
      })
      .andWhere('notification.deliveredAt IS NULL')
      .andWhere('notification.deliveryAttemptCount < 10')
      .andWhere('notification.deliveryAttemptAbortedAt IS NULL')
      .andWhere('notification.createdAt >= :monthAgo', { monthAgo: oneMonthAgo })
      .orderBy('notification.nextDeliveryAttemptAt', 'ASC')
      .take(200)
      .getMany()

    if (notifications.length === 0) {
      return
    }

    console.log(`Queueing ${notifications.length} webhook notifications for retry`)

    for (const notification of notifications) {
      await this.webhookQueueService.addWebhookDeliveryJob(
        notification._id.toString(),
      )
    }
  }

  private getAutoDisableConfig(): {
    threshold: number
    lookbackDays: number
    minFailureRate: number
  } {
    const threshold = Math.max(
      1,
      parseInt(process.env.WEBHOOK_AUTO_DISABLE_FAILURE_THRESHOLD ?? '50', 10) || 50,
    )
    const lookbackDays = Math.max(
      1,
      Math.min(
        365,
        parseInt(process.env.WEBHOOK_AUTO_DISABLE_LOOKBACK_DAYS ?? '30', 10) || 30,
      ),
    )
    const minFailureRate = Math.min(
      1,
      Math.max(
        0.01,
        parseFloat(process.env.WEBHOOK_AUTO_DISABLE_MIN_FAILURE_RATE ?? '0.50') || 0.5,
      ),
    )
    return { threshold, lookbackDays, minFailureRate }
  }

  @Cron('0 6 * * *')
  async autoDisableSubscriptionsWithHighFailureRate() {
    try {
      await this.disableSubscriptionsWithHighFailureRate()
      pingJob(MonitoredJob.webhookAutoDisable)
    } catch (error) {
      console.error('Webhook auto-disable sweep failed:', error)
    }
  }

  private async disableSubscriptionsWithHighFailureRate() {
    const { threshold, lookbackDays, minFailureRate } = this.getAutoDisableConfig()
    const now = new Date()
    const since = new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000)
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const graceHours = Math.max(
      0,
      // Default: 30 days
      parseInt(process.env.WEBHOOK_AUTO_DISABLE_GRACE_HOURS ?? '720', 10) || 720,
    )
    const graceSince = new Date(now.getTime() - graceHours * 60 * 60 * 1000)

    const subscriptionCounts =     await this.dataSource.query(
      `SELECT webhook_subscription_id AS subscriptionId, COUNT(*) AS count
       FROM webhook_notifications
       WHERE delivered_at IS NULL
         AND COALESCE(last_delivery_attempt_at, created_at) >= ?
         AND (delivery_attempt_aborted_at IS NOT NULL OR delivery_attempt_count >= 10)
       GROUP BY webhook_subscription_id
       HAVING COUNT(*) >= ?`,
      [since, threshold],
    )

    if (subscriptionCounts.length === 0) {
      return
    }

    const subscriptionIds = subscriptionCounts.map((s) => s.subscriptionId)
    const failureCountBySubscriptionId = new Map<string, number>(
      subscriptionCounts.map((s) => [String(s.subscriptionId), Number(s.count)]),
    )

    const successCounts = subscriptionIds.length
      ? await this.dataSource.query(
          `SELECT webhook_subscription_id AS subscriptionId, COUNT(*) AS count
           FROM webhook_notifications
           WHERE webhook_subscription_id IN (?) AND delivered_at >= ?
           GROUP BY webhook_subscription_id`,
          [subscriptionIds, since],
        )
      : []
    const successCountBySubscriptionId = new Map<string, number>(
      successCounts.map((s) => [String(s.subscriptionId), Number(s.count)]),
    )

    const subscriptionsToDisable: { subscriptionId: string; failureCount: number; successCount: number; totalAttempts: number; failureRatePercent: number }[] = []
    for (const s of subscriptionCounts) {
      const sid = String(s.subscriptionId)
      const failureCount = failureCountBySubscriptionId.get(sid) ?? 0
      const successCount = successCountBySubscriptionId.get(sid) ?? 0
      const totalAttempts = failureCount + successCount
      const failureRate = totalAttempts > 0 ? failureCount / totalAttempts : 0
      if (failureRate >= minFailureRate) {
        const failureRatePercent = Math.round(failureRate * 100)
        subscriptionsToDisable.push({
          subscriptionId: sid,
          failureCount,
          successCount,
          totalAttempts,
          failureRatePercent,
        })
      }
    }

    if (subscriptionsToDisable.length === 0) {
      return
    }

    const subscriptionIdSet = new Set(subscriptionsToDisable.map((s) => s.subscriptionId))
    const activeIds = subscriptionIds.filter((id) =>
      subscriptionIdSet.has(String(id)),
    )
    const activeSubscriptions = activeIds.length
      ? await this.webhookSubscriptionRepository.findBy({
          _id: In(activeIds.map(String)),
          isActive: true,
          deletedAt: null,
        })
      : []

    const ctaUrlBase = process.env.FRONTEND_URL || 'https://app.textbee.dev'
    const disabledInThisRun: {
      subscriptionId: string
      deliveryUrl: string
      failureCount: number
      successCount: number
      totalAttempts: number
      failureRatePercent: number
      lookbackDays: number
      userName: string
      userEmail: string
    }[] = []

    for (const subscription of activeSubscriptions) {
      const stats = subscriptionsToDisable.find(
        (s) => s.subscriptionId === subscription._id.toString(),
      )
      if (!stats) continue

      if (
        graceHours > 0 &&
        subscription?.lastEnabledAt &&
        subscription.lastEnabledAt >= graceSince
      ) {
        continue
      }

      if (
        subscription?.lastDeliverySuccessAt &&
        subscription.lastDeliverySuccessAt >= twentyFourHoursAgo
      ) {
        continue
      }

      const { failureCount, successCount, totalAttempts, failureRatePercent } = stats
      const noteText = `Auto-disabled: ${failureCount} failed and ${successCount} succeeded (${totalAttempts} total) in the last ${lookbackDays} days — failure rate ${failureRatePercent}%. Re-enable in dashboard when your endpoint is ready.`
      const noteEntry = { at: new Date(), text: noteText }

      const notes = [...(subscription.notes ?? []), noteEntry]
      const result = await this.webhookSubscriptionRepository.update(
        { _id: subscription._id, isActive: true, deletedAt: null },
        { isActive: false, notes },
      )

      if (!result.affected) {
        continue
      }

      const user = await this.usersService.findOne({
        _id: subscription.user,
      })

      disabledInThisRun.push({
        subscriptionId: subscription._id.toString(),
        deliveryUrl: subscription.deliveryUrl ?? '',
        failureCount,
        successCount,
        totalAttempts,
        failureRatePercent,
        lookbackDays,
        userName: user?.name ?? '—',
        userEmail: user?.email ?? '—',
      })

      if (!user?.email) {
        console.log(
          `Webhook subscription ${subscription._id} auto-disabled but no user/email to notify`,
        )
        continue
      }
      if (skipReason(user, false)) {
        console.log(
          `Webhook subscription ${subscription._id} auto-disabled, owner is banned or pending deletion`,
        )
        continue
      }

      try {
        await this.mailService.sendEmailFromTemplate({
          to: user.email,
          subject: 'Your webhook was paused – textbee',
          template: 'webhook-subscription-disabled',
          context: {
            name: firstName(user.name),
            title: 'Your webhook was paused',
            subscriptionName: subscription.name ?? '',
            deliveryUrl: subscription.deliveryUrl ?? '',
            failureCount,
            successCount,
            totalAttempts,
            failureRatePercent,
            lookbackDays,
            ctaUrl: `${ctaUrlBase}/dashboard/account`,
            ctaLabel: 'Re-enable in dashboard',
          },
        }, {
          userId: user._id,
          category: 'webhook',
          meta: { webhookSubscriptionId: subscription._id },
          redactContextKeys: ['deliveryUrl'],
        })
      } catch (e) {
        console.log(
          `Failed to send webhook-disabled email to ${user.email}:`,
          e,
        )
      }
    }

    const adminEmail = process.env.ADMIN_EMAIL
    if (disabledInThisRun.length > 0 && adminEmail) {
      const runAt = now.toISOString()
      try {
        await this.mailService.sendEmailFromTemplate({
          to: adminEmail,
          subject: `Webhook auto-disable: ${disabledInThisRun.length} subscription(s) – ${runAt.slice(0, 10)}`,
          template: 'webhook-auto-disable-admin-summary',
          context: {
            title: 'Webhook auto-disable summary',
            runAt,
            count: disabledInThisRun.length,
            rows: disabledInThisRun.map((d) => ({
              id: d.subscriptionId,
              deliveryUrl: redactDeliveryUrl(d.deliveryUrl),
              failed: d.failureCount,
              total: d.totalAttempts,
              failureRate: d.failureRatePercent,
            })),
          },
        }, {
          category: 'webhook',
          meta: {
            webhookSubscriptionIds: disabledInThisRun.map((d) => d.subscriptionId),
          },
        })
      } catch (e) {
        console.log(`Failed to send webhook auto-disable admin summary to ${adminEmail}:`, e)
      }
    }
  }
}
