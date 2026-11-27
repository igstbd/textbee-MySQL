import { Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, Repository } from 'typeorm'
import { MailService } from '../../mail/mail.service'
import {
  formatCount,
  formatDateTime,
  pluralize,
  sanitizeUserText,
  TemplateVars,
} from '../../mail/email-render'
import {
  billingEmailUrl,
  scaleUpgradeUrl,
  upgradeUrl,
} from '../../mail/email-links'
import { UserEntity } from '../../database/entities/user.entity'
import {
  BillingNotificationEntity,
  PlanEntity,
} from '../billing.entity'
import { noticePeriodStart } from '../billing-notifications.service'
import { localMidnight, planLabel, USAGE_EMAIL_LIMITS } from '../usage-emails'
import {
  CheckoutPromotionService,
  LivePromotion,
  planPromotion,
} from '../checkout-promotion.service'
import {
  BackgroundJobHandlerContext,
  BackgroundQueueService,
} from '../../database/background-queue.service'
import { isDatabaseId } from '../../database/id'

type BillingNotificationPayload = {
  notificationId: string
  userId: string
  type: string
  title: string
  message: string
  meta: Record<string, any>
  createdAt: Date
  sendEmail?: boolean
  emailKey?: string
}

type BillingNotificationJob = {
  id: string
  data: BillingNotificationPayload
}

const LABEL_PERIOD = 'Messages in this billing period'
const LABEL_TODAY = 'Messages used today'

// Notices queued before billing periods carry no reset time, so the send fails visibly.
const resetDate = (
  meta: Record<string, any>,
  now: Date,
): string | undefined => {
  const at = meta.monthlyResetAt ? new Date(meta.monthlyResetAt) : undefined
  return at && !Number.isNaN(at.getTime()) ? formatDateTime(at, now) : undefined
}

const left = (limit: number, used: number) =>
  formatCount(Math.max(0, Number(limit) - Number(used)))

// Plan prices are stored in cents; a missing price leaves its value unset so the send fails visibly.
const money = (cents: unknown): string | undefined =>
  typeof cents === 'number' && cents > 0
    ? `$${(cents / 100).toFixed(2)}`
    : undefined

const priceVars = (
  prefix: string,
  plan: { monthlyPrice?: number; yearlyPrice?: number },
) => ({
  [`${prefix}Price`]: money(plan.monthlyPrice),
  [`${prefix}YearlyPrice`]: money(plan.yearlyPrice),
  [`${prefix}YearlyMonthly`]: money(
    typeof plan.yearlyPrice === 'number'
      ? Math.round(plan.yearlyPrice / 12)
      : undefined,
  ),
})

// Promotion values are always set; an empty string hides a {{#promoPercent}} section.
const NO_PROMOTION = {
  promoLabel: '',
  promoPercent: '',
  promoEndsOn: '',
  proSalePrice: '',
  proSaleYearlyPrice: '',
  proSaleYearlyMonthly: '',
  scaleSalePrice: '',
  scaleSaleYearlyPrice: '',
  scaleSaleYearlyMonthly: '',
}

// The end is shown as a Pacific date, the time zone the promotion ends in.
const promoEndsOn = (iso: string | null): string =>
  iso
    ? new Intl.DateTimeFormat('en-US', {
        month: 'long',
        day: 'numeric',
        timeZone: 'America/Los_Angeles',
      }).format(new Date(iso))
    : ''

const saleVars = (
  prefix: string,
  plan: PlanEntity | undefined,
  live: LivePromotion | null,
) => {
  const sale = plan ? planPromotion(plan, live) : null
  return {
    [`${prefix}SalePrice`]: money(sale?.monthlyPrice) ?? '',
    [`${prefix}SaleYearlyPrice`]: money(sale?.yearlyPrice) ?? '',
    [`${prefix}SaleYearlyMonthly`]:
      money(
        typeof sale?.yearlyPrice === 'number'
          ? Math.round(sale.yearlyPrice / 12)
          : undefined,
      ) ?? '',
  }
}

// Templates whose copy may carry the promotion line. Paid plans get none.
const PROMOTION_EMAIL_KEYS = ['U1', 'U2', 'U3', 'U4', 'U6']

// The copy reads "X% off Pro, forever. Pro is {yearly} a year ... Ends {date}",
// so every value stays empty unless all of that is true.
const promotionVars = (
  pro: PlanEntity | undefined,
  scale: PlanEntity | undefined,
  live: LivePromotion | null,
): TemplateVars => {
  const proSale = pro ? planPromotion(pro, live) : null
  if (
    !proSale ||
    proSale.duration !== 'forever' ||
    proSale.yearlyPrice === null ||
    !proSale.endsAt
  ) {
    return { ...NO_PROMOTION }
  }
  return {
    promoLabel: proSale.label,
    promoPercent: String(proSale.percentOff),
    promoEndsOn: promoEndsOn(proSale.endsAt),
    ...saleVars('pro', pro, live),
    ...saleVars('scale', scale, live),
  }
}

@Injectable()
export class BillingNotificationsProcessor implements OnModuleInit {
  private readonly logger = new Logger(BillingNotificationsProcessor.name)

  constructor(
    private readonly mailService: MailService,
    @InjectRepository(BillingNotificationEntity)
    private readonly notificationRepository: Repository<BillingNotificationEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    @InjectRepository(PlanEntity)
    private readonly planRepository: Repository<PlanEntity>,
    private readonly dataSource: DataSource,
    private readonly checkoutPromotion: CheckoutPromotionService,
    private readonly queue: BackgroundQueueService,
  ) {}

  onModuleInit(): void {
    this.queue.registerHandler(
      'billing-notifications',
      'send',
      async (payload, context: BackgroundJobHandlerContext) => {
        if (
          !isDatabaseId(payload.notificationId) ||
          !isDatabaseId(payload.userId) ||
          typeof payload.type !== 'string' ||
          typeof payload.title !== 'string' ||
          typeof payload.message !== 'string'
        ) {
          throw new Error('Invalid billing notification queue payload')
        }
        const createdAt = new Date(String(payload.createdAt))
        if (Number.isNaN(createdAt.getTime())) {
          throw new Error('Invalid billing notification creation time')
        }
        const meta =
          typeof payload.meta === 'object' &&
          payload.meta !== null &&
          !Array.isArray(payload.meta)
            ? (payload.meta as Record<string, any>)
            : {}
        await this.handleSend({
          id: context.id,
          data: {
            notificationId: payload.notificationId,
            userId: payload.userId,
            type: payload.type,
            title: payload.title,
            message: payload.message,
            meta,
            createdAt,
            ...(payload.sendEmail === true && { sendEmail: true }),
            ...(typeof payload.emailKey === 'string' && {
              emailKey: payload.emailKey,
            }),
          },
        })
      },
      1,
    )
  }

  async handleSend(job: BillingNotificationJob) {
    const { emailKey, userId, notificationId, type } = job.data ?? {}
    // Jobs queued before templates carry no key and are dropped.
    if (!job.data?.sendEmail || !emailKey || !USAGE_EMAIL_LIMITS[emailKey]) {
      return
    }

    const now = new Date()
    const cappedFrom = await this.cappedFrom(
      userId,
      emailKey,
      now,
      noticePeriodStart(job.data.meta),
    )
    if (cappedFrom) {
      await this.recordAttempt(notificationId, emailKey, 'skipped', cappedFrom)
      return
    }

    const vars = await this.buildVars(
      emailKey,
      userId,
      job.data.meta ?? {},
      now,
    )
    const result = await this.mailService.sendTemplated({
      key: emailKey,
      userId,
      vars,
      meta: { billingNotificationId: notificationId, notificationType: type },
    })
    await this.recordAttempt(notificationId, emailKey, result, now)
  }

  private async recordAttempt(
    notificationId: string,
    emailKey: string,
    result: 'sent' | 'skipped' | 'failed',
    at: Date,
  ) {
    const update: Partial<BillingNotificationEntity> = {
      lastEmailKey: emailKey,
      lastEmailAttemptAt: at,
      lastEmailResult: result,
    }
    if (result === 'sent') {
      update.lastEmailSentAt = at
    }
    const query = this.notificationRepository
      .createQueryBuilder()
      .update()
      .set({
        ...update,
        ...(result === 'sent' && { sentEmailCount: () => 'sent_email_count + 1' }),
      })
      .where('id = :notificationId', { notificationId })
    await query.execute()
  }

  /** When this template is capped, the time its gate should count from; otherwise null. */
  async cappedFrom(
    userId: string,
    key: string,
    now: Date,
    periodStart?: Date,
  ): Promise<Date | null> {
    const { windowMs, perPeriod, maxInWindow } = USAGE_EMAIL_LIMITS[key]
    const lastSince =
      perPeriod && periodStart
        ? periodStart
        : new Date(now.getTime() - windowMs)
    const lastRows = await this.dataSource.query(
      'SELECT sent_at AS sentAt FROM sent_emails WHERE user_id = ? AND type = ? AND status = ? AND sent_at >= ? ORDER BY sent_at DESC LIMIT 1',
      [String(userId), key, 'sent', lastSince],
    )
    if (lastRows[0]?.sentAt) return new Date(lastRows[0].sentAt)
    if (
      maxInWindow &&
      Number(
        (
          await this.dataSource.query(
            'SELECT COUNT(*) AS count FROM sent_emails WHERE user_id = ? AND type = ? AND status = ? AND sent_at >= ?',
            [
              String(userId),
              key,
              'sent',
              new Date(now.getTime() - maxInWindow.windowMs),
            ],
          )
        )[0]?.count ?? 0,
      ) >= maxInWindow.count
    ) {
      return now
    }
    return null
  }

  async buildVars(
    key: string,
    userId: string,
    meta: Record<string, any>,
    now: Date,
  ): Promise<TemplateVars> {
    const user = String(userId)
    const vars: TemplateVars = {
      billingUrl: billingEmailUrl(key),
      upgradeUrl: upgradeUrl(key),
      scaleUpgradeUrl: scaleUpgradeUrl(key),
      headroomPercent: '10%',
      planName: planLabel(meta.planName),
      ...NO_PROMOTION,
    }

    if (key.startsWith('U1') || key.startsWith('U2')) {
      Object.assign(vars, {
        used: formatCount(meta.processedSmsLastMonth),
        limit: formatCount(meta.monthlyLimit),
        left: left(meta.monthlyLimit, meta.processedSmsLastMonth),
        usageLabel: LABEL_PERIOD,
        resetDate: resetDate(meta, now),
      })
    }
    if (key === 'U3' || key === 'U4') {
      const account = await this.userRepository.findOneBy({ _id: user })
      Object.assign(vars, {
        used: formatCount(meta.processedSmsToday),
        limit: formatCount(meta.dailyLimit),
        left: left(meta.dailyLimit, meta.processedSmsToday),
        usageLabel: LABEL_TODAY,
        localMidnight: localMidnight(
          account?.signupCountry,
          now,
          (account?.access as Record<string, any> | undefined)?.lastLocation
            ?.timezone ??
            (account?.signupLocation as Record<string, any> | undefined)?.timezone,
        ),
      })
    }
    if (key === 'U5') {
      // One template, two versions: batch size, or a batch larger than the room left.
      const daily = meta.roomWindow === 'daily'
      const roomCase =
        meta.roomWindow === 'daily' || meta.roomWindow === 'monthly'
      const reset = resetDate(meta, now)
      Object.assign(vars, {
        attempted: formatCount(meta.attempted),
        bulkLimit: roomCase ? '' : formatCount(meta.bulkSendLimit),
        roomLeft: roomCase
          ? pluralize(Number(meta.roomLeft), 'message', 'messages')
          : '',
        roomWindow: roomCase
          ? daily
            ? 'left today'
            : 'left in your monthly allowance'
          : '',
        roomResetNote: roomCase
          ? daily
            ? 'midnight UTC'
            : reset && `your allowance resets on ${reset}`
          : '',
      })
    }
    if (key === 'U6_paid') vars.deviceLimit = formatCount(meta.deviceLimit)

    if (key === 'U6') vars.deviceName = await this.deviceName(user)
    if (['U1', 'U2', 'U2_paid', 'U3', 'U4', 'U6'].includes(key)) {
      const plans = await this.planRepository
        .createQueryBuilder('plan')
        .where('plan.name IN (:...names)', { names: ['pro', 'scale'] })
        .getMany()
      const pro = plans.find((p) => p.name === 'pro')
      const scale = plans.find((p) => p.name === 'scale')
      // A missing plan leaves its values unset, so the send fails visibly.
      if (pro) {
        vars.proMonthlyLimit = formatCount(pro.monthlyLimit)
        vars.proDeviceLimit = formatCount(pro.deviceLimit ?? -1)
        Object.assign(vars, priceVars('pro', pro))
      }
      if (scale) {
        vars.scaleMonthlyLimit = formatCount(scale.monthlyLimit)
        vars.scaleDeviceLimit = formatCount(scale.deviceLimit ?? -1)
        Object.assign(vars, priceVars('scale', scale))
      }
      if (PROMOTION_EMAIL_KEYS.includes(key)) {
        // Eligibility uses the clock after the lookup; the job time drives usage.
        const live = await this.checkoutPromotion.getLivePromotion()
        Object.assign(vars, promotionVars(pro, scale, live))
      }
    }
    return vars
  }

  private async deviceName(user: string): Promise<string> {
    const devices = await this.dataSource.query(
      'SELECT name, brand, model FROM devices WHERE user_id = ? AND enabled = 1 ORDER BY created_at ASC LIMIT 1',
      [String(user)],
    )
    const device = devices[0]
    const raw =
      device?.name || [device?.brand, device?.model].filter(Boolean).join(' ')
    return sanitizeUserText(raw) || 'your phone'
  }
}
