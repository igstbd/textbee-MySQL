import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { DataSource, Repository } from 'typeorm'
import { PAID_MONTHLY_LIMIT_MULTIPLIER } from '../billing/billing.service'
import { UserEntity } from '../database/entities/user.entity'
import { EvaluationContext } from './rules/types'
import {
  allowancePercent,
  billingPeriod,
  dailyWindowStart,
  periodAnchor,
} from './rules/usage-window'
import { NotificationSettingsEntity } from '../database/entities/notification.entity'
import {
  hoursSincePermissionFailure,
  needsSmsPermission,
  permissionFailureAt,
} from './rules/sms-permission'

// The resolver half of the attribute registry. The same attributes are resolved
// attributes from the same stored data, so its preview cannot disagree with what
// this feed serves.
//
// Four groups cost a query, and each is loaded only when some active audience
// actually asks for it. Most campaigns target plan and tenure, which are already
// on the user document the auth guard loaded, so the common feed adds no reads
// at all.

const DAY_MS = 24 * 60 * 60 * 1000

const daysSince = (
  value: Date | null | undefined,
  now: Date,
): number | undefined =>
  value
    ? Math.floor((now.getTime() - new Date(value).getTime()) / DAY_MS)
    : undefined

const daysUntil = (
  value: Date | null | undefined,
  now: Date,
): number | undefined =>
  value
    ? Math.floor((new Date(value).getTime() - now.getTime()) / DAY_MS)
    : undefined

const groupOf = (key: string): string => key.split('.')[0]

export interface BuildContextInput {
  user: UserEntity & { _id: any }
  settings: Pick<NotificationSettingsEntity, 'latestAppVersionCode'>
  now: Date
  /** Attribute keys mentioned by the candidates being evaluated. */
  referenced: Iterable<string>
}

interface EffectiveLimits {
  monthlyAllowance?: number
  dailyAllowance?: number
  monthlyPeriodStart: Date
}

@Injectable()
export class NotificationContextLoader {
  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    private readonly dataSource: DataSource,
  ) {}

  async build(input: BuildContextInput): Promise<EvaluationContext> {
    const { user, settings, now } = input
    const referenced = new Set(input.referenced)
    const groups = new Set([...referenced].map(groupOf))

    const needsSubscription = groups.has('subscription') || groups.has('usage')
    const needsUsage = groups.has('usage')
    const needsWaiver = referenced.has('user.verificationWaived')
    const needsSending = groups.has('sending')

    let context: EvaluationContext = {
      ...this.userContext(user, now),
      ...this.clientContext(user, now),
      ...this.onboardingContext(user),
      ...this.milestonesContext(user, now),
      ...this.statsContext(user, settings),
    }

    if (needsWaiver) {
      context['user.verificationWaived'] = await this.verificationWaived(
        String(user._id),
      )
    }

    if (needsSending) {
      context = {
        ...context,
        ...(await this.sendingContext(String(user._id), now)),
      }
    }

    if (needsSubscription) {
      const { context: subscriptionContext, limits } =
        await this.subscriptionContext(user, now)
      context = { ...context, ...subscriptionContext }

      if (needsUsage) {
        context = {
          ...context,
          ...(await this.usageContext(String(user._id), now, limits)),
        }
      }
    }

    return context
  }

  private userContext(user: any, now: Date): EvaluationContext {
    return {
      'user.accountAgeDays': daysSince((user as any).createdAt, now),
      // A real boolean, not the raw date. Unverified accounts have no date at
      // all rather than a null one, which is exactly why the original
      // verification gate never fired for anybody.
      'user.emailVerified': Boolean(user.emailVerifiedAt),
      'user.country': user.signupCountry ?? undefined,
      'user.accessCountries': user.access?.countries ?? [],
      'user.signupSource': user.signupSource ?? undefined,
      'user.signupDevice': user.signupDevice ?? undefined,
      'user.marketingOptIn': Boolean(user.marketingOptIn),
      'user.daysSinceLastLogin': daysSince(user.lastLoginAt, now),
      'user.deletionRequested': Boolean(user.accountDeletionRequestedAt),
      'user.role': user.role ?? undefined,
      'user.isBanned': Boolean(user.isBanned),
    }
  }

  private clientContext(user: any, now: Date): EvaluationContext {
    // client.last only fills in over time, so a recent account may have nothing
    // but its signup client.
    const client = user.client?.last ?? user.client?.signup
    return {
      'client.os': client?.os ?? undefined,
      'client.browser': client?.browser ?? undefined,
      'client.device': client?.device ?? undefined,
      'client.daysSinceLastSeen': daysSince(user.client?.last?.at, now),
    }
  }

  private onboardingContext(user: any): EvaluationContext {
    return {
      'onboarding.completed': Boolean(user.onboarding?.completedAt),
      'onboarding.currentStepId': user.onboarding?.currentStepId ?? undefined,
    }
  }

  private milestonesContext(user: any, now: Date): EvaluationContext {
    // These were added in September 2026 and not backfilled, so an older
    // account reads as never having reached a step it in fact reached. The
    // backfill in user-rollup.service fills them in; until it has run for an
    // account, treat milestone targeting as unreliable rather than wrong.
    const milestones = user.milestones
    return {
      'milestones.hasDevice': Boolean(milestones?.firstDeviceAt),
      'milestones.hasApiKey': Boolean(milestones?.firstApiKeyAt),
      // Backed by the rollup as well as the milestone, so this one boolean is
      // trustworthy even for an account the milestone backfill has not reached.
      // The rollup half only counts once it has been computed.
      'milestones.hasSentSms':
        Boolean(milestones?.firstSmsAt) ||
        (Boolean(user.rollup?.computedAt) &&
          (user.rollup?.totalSentSms ?? 0) > 0),
      'milestones.hasPaid': Boolean(milestones?.firstPaidAt),
      'milestones.daysSinceFirstSms': daysSince(milestones?.firstSmsAt, now),
    }
  }

  private statsContext(
    user: UserEntity & { _id: any },
    settings: Pick<NotificationSettingsEntity, 'latestAppVersionCode'>,
  ): EvaluationContext {
    // Straight off the rollup. Deriving these here instead would mean scanning
    // every device document on every dashboard load.
    const rollup: any = user.rollup
    // Nothing here is trusted until the rollup has actually been computed.
    // Without this gate an account nobody has measured reads as owning zero
    // devices, which is a targetable fact rather than an absence, and campaigns
    // aimed at "no devices yet" would go to the whole unmeasured population.
    const measured = Boolean(rollup?.computedAt)
    const oldest = rollup?.minAppVersionCode
    const latest = settings.latestAppVersionCode

    return {
      'stats.deviceCount': measured ? rollup.deviceCount : undefined,
      'stats.apiKeyCount': measured ? rollup.apiKeyCount : undefined,
      'stats.totalSentSms': measured ? rollup.totalSentSms : undefined,
      'stats.hasOutdatedApp':
        !measured ||
        oldest === undefined ||
        oldest === null ||
        latest === undefined ||
        latest === null
          ? undefined
          : oldest < latest,
    }
  }

  private async subscriptionContext(
    user: UserEntity & { _id: any },
    now: Date,
  ): Promise<{ context: EvaluationContext; limits: EffectiveLimits }> {
    const [subscription] = await this.dataSource.query(
      `SELECT s.status, s.cancel_at_period_end AS cancelAtPeriodEnd,
              s.current_period_end AS currentPeriodEnd,
              s.subscription_start_date AS subscriptionStartDate,
              s.created_at AS createdAt,
              s.custom_monthly_limit AS customMonthlyLimit,
              s.custom_daily_limit AS customDailyLimit,
              p.name AS planName, p.monthly_price AS monthlyPrice,
              p.monthly_limit AS monthlyLimit, p.daily_limit AS dailyLimit
         FROM subscriptions s
         LEFT JOIN plans p ON p.id = s.plan_id
        WHERE s.user_id = ? AND s.is_active = 1
        LIMIT 1`,
      [String(user._id)],
    )

    // An account with no subscription row is on free and active, which is how
    // the rest of the app already treats it.
    const [freePlan] = subscription?.planName
      ? [subscription]
      : await this.dataSource.query(
          `SELECT name AS planName, monthly_price AS monthlyPrice,
                  monthly_limit AS monthlyLimit, daily_limit AS dailyLimit
             FROM plans WHERE name = ? LIMIT 1`,
          ['free'],
        )

    const planName: string | undefined = freePlan?.planName
    const isPaid = Boolean(
      planName && planName !== 'free' && (freePlan?.monthlyPrice ?? 0) > 0,
    )

    // Custom overrides on the subscription win over the plan's own limits.
    const monthlyLimit =
      subscription?.customMonthlyLimit ?? freePlan?.monthlyLimit
    const dailyLimit = subscription?.customDailyLimit ?? freePlan?.dailyLimit

    // Paid plans may run a little past the nominal monthly limit before sends
    // are refused, so measuring against the plain limit would report 100% while
    // sending still works. That mismatch is the thing these alerts exist to
    // stop getting wrong.
    const monthlyAllowance =
      isPaid && typeof monthlyLimit === 'number' && monthlyLimit > 0
        ? Math.floor(monthlyLimit * PAID_MONTHLY_LIMIT_MULTIPLIER)
        : monthlyLimit

    const anchor =
      periodAnchor({
        signupAt: user.createdAt ?? now,
        subscription: subscription
          ? {
              planName,
              subscriptionStartDate: subscription.subscriptionStartDate,
              createdAt: subscription.createdAt,
            }
          : null,
      }) ?? now

    return {
      context: {
        'subscription.planName': planName ?? undefined,
        'subscription.isPaid': isPaid,
        'subscription.status': subscription?.status ?? 'active',
        'subscription.cancelAtPeriodEnd': Boolean(
          subscription?.cancelAtPeriodEnd,
        ),
        'subscription.daysUntilPeriodEnd': daysUntil(
          subscription?.currentPeriodEnd,
          now,
        ),
      },
      limits: {
        monthlyAllowance,
        dailyAllowance: dailyLimit,
        monthlyPeriodStart: billingPeriod(anchor, now).start,
      },
    }
  }

  private async usageContext(
    userId: string,
    now: Date,
    limits: EffectiveLimits,
  ): Promise<EvaluationContext> {
    // Counted on demand against the same windows the quota gate uses, rather
    // than read from a stored counter. A number that disagreed with the real
    // wall would make these warnings lie.
    const [dailyCount, monthlyCount] = await Promise.all([
      this.countSms(userId, dailyWindowStart(now)),
      this.countSms(userId, limits.monthlyPeriodStart),
    ])

    return {
      'usage.dailyCount': dailyCount,
      'usage.monthlyCount': monthlyCount,
      'usage.dailyPercent': allowancePercent(dailyCount, limits.dailyAllowance),
      'usage.monthlyPercent': allowancePercent(
        monthlyCount,
        limits.monthlyAllowance,
      ),
    }
  }

  private async countSms(userId: string, since: Date): Promise<number> {
    const [row] = await this.dataSource.query(
      'SELECT COUNT(*) AS count FROM sms WHERE user_id = ? AND created_at >= ?',
      [userId, since],
    )
    return Number(row?.count ?? 0)
  }

  private async sendingContext(
    userId: string,
    now: Date,
  ): Promise<EvaluationContext> {
    const status = await this.loadSmsPermissionStatus(userId, now)
    return {
      'sending.needsSmsPermission': status.needsSmsPermission ?? undefined,
      'sending.hoursSinceLastPermissionFailure':
        status.hoursSinceFailure ?? undefined,
    }
  }

  private async verificationWaived(userId: string): Promise<boolean> {
    const record = await this.userRepository
      .createQueryBuilder('user')
      .addSelect('user.emailVerificationWaivedAt')
      .where('user._id = :userId', { userId })
      .getOne()
    return Boolean(record?.emailVerificationWaivedAt)
  }

  private async loadSmsPermissionStatus(userId: string, now: Date) {
    const [last] = await this.dataSource.query(
      `SELECT id, status, error_code AS errorCode, created_at AS createdAt,
              updated_at AS updatedAt, failed_at AS failedAt,
              device_id AS device, sim_subscription_id AS simSubscriptionId,
              sim_slot_index AS simSlotIndex
         FROM sms
        WHERE user_id = ? AND type = 'SENT'
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [userId],
    )
    const [device] =
      last?.status === 'failed' &&
      last?.errorCode === 'PERMISSION_DENIED' &&
      last.device
        ? await this.dataSource.query(
            `SELECT id, enabled, name, brand, model,
                    app_state_info AS appStateInfo
               FROM devices WHERE id = ? LIMIT 1`,
            [last.device],
          )
        : []
    const needs = needsSmsPermission(last, device)
    return {
      needsSmsPermission: needs,
      hoursSinceFailure:
        needs === true
          ? hoursSincePermissionFailure(last, device, now)
          : undefined,
      failedAt: needs === true ? permissionFailureAt(last) : undefined,
    }
  }
}
