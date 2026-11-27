import { NotificationContextLoader } from './context-loader'

const USER_ID = '507f1f77bcf86cd799439011'
const NOW = new Date('2026-09-27T12:00:00.000Z')

const build = (
  over: {
    subscription?: any
    plan?: any
    waived?: boolean
    lastSent?: any
    device?: any
    smsCount?: number
  } = {},
) => {
  const userQuery = {
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    getOne: jest
      .fn()
      .mockResolvedValue(
        over.waived ? { emailVerificationWaivedAt: NOW } : null,
      ),
  }
  const userRepository: any = {
    createQueryBuilder: jest.fn().mockReturnValue(userQuery),
  }
  const dataSource: any = {
    query: jest.fn().mockImplementation((sql: string) => {
      if (sql.includes('FROM subscriptions')) {
        const row = over.subscription
        if (!row) return Promise.resolve([])
        const plan = row.plan ?? {}
        return Promise.resolve([
          {
            ...row,
            planName: plan.name,
            monthlyPrice: plan.monthlyPrice,
            monthlyLimit: plan.monthlyLimit,
            dailyLimit: plan.dailyLimit,
          },
        ])
      }
      if (sql.includes('FROM plans')) {
        return Promise.resolve([
          over.plan ?? {
            planName: 'free',
            monthlyPrice: 0,
            monthlyLimit: 500,
            dailyLimit: 50,
          },
        ])
      }
      if (sql.includes('COUNT(*)')) {
        return Promise.resolve([{ count: over.smsCount ?? 7 }])
      }
      if (sql.includes('FROM sms')) {
        return Promise.resolve(over.lastSent ? [over.lastSent] : [])
      }
      if (sql.includes('FROM devices')) {
        return Promise.resolve(over.device ? [over.device] : [])
      }
      return Promise.resolve([])
    }),
  }
  const loader = new NotificationContextLoader(userRepository, dataSource)
  return { loader, userRepository, dataSource, userQuery }
}

const account = (over: Record<string, any> = {}) =>
  ({
    _id: USER_ID,
    createdAt: new Date('2026-08-28T12:00:00.000Z'),
    emailVerifiedAt: undefined,
    role: 'REGULAR',
    access: { countries: ['US', 'CA'] },
    milestones: {},
    onboarding: { currentStepId: 'verify_email' },
    rollup: {},
    ...over,
  }) as any

const settings = { latestAppVersionCode: 20 }

describe('context loading follows referenced attributes', () => {
  it('does not query the database for account-only attributes', async () => {
    const t = build()
    await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['user.accountAgeDays', 'milestones.hasDevice'],
    })
    expect(t.dataSource.query).not.toHaveBeenCalled()
    expect(t.userRepository.createQueryBuilder).not.toHaveBeenCalled()
  })

  it('reads the subscription only when plan attributes are referenced', async () => {
    const t = build()
    await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['subscription.planName'],
    })
    expect(t.dataSource.query.mock.calls[0][0]).toContain('FROM subscriptions')
    expect(t.dataSource.query).toHaveBeenCalledTimes(2)
  })

  it('counts SMS only when usage attributes are referenced', async () => {
    const t = build()
    const context = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['usage.monthlyPercent'],
    })
    expect(
      t.dataSource.query.mock.calls.filter(([sql]) => sql.includes('COUNT(*)')),
    ).toHaveLength(2)
    expect(context['usage.monthlyCount']).toBe(7)
  })

  it('reads the verification waiver only when referenced', async () => {
    const t = build({ waived: true })
    const without = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['user.emailVerified'],
    })
    expect(t.userRepository.createQueryBuilder).not.toHaveBeenCalled()
    expect(without['user.verificationWaived']).toBeUndefined()
    const withWaiver = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['user.verificationWaived'],
    })
    expect(withWaiver['user.verificationWaived']).toBe(true)
  })
})

describe('account attributes', () => {
  it('turns an absent verification date into false and computes age in days', async () => {
    const t = build()
    const context = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: [],
    })
    expect(context['user.emailVerified']).toBe(false)
    expect(context['user.accountAgeDays']).toBe(30)
  })

  it('falls back to the signup client if no later client has been seen', async () => {
    const t = build()
    const context = await t.loader.build({
      user: account({
        client: { signup: { os: 'Android', browser: 'Chrome' } },
      }),
      settings,
      now: NOW,
      referenced: [],
    })
    expect(context['client.os']).toBe('Android')
    expect(context['client.daysSinceLastSeen']).toBeUndefined()
  })
})

describe('rollup statistics', () => {
  it('reports measured counts and leaves unmeasured counts unknown', async () => {
    const t = build()
    const measured = await t.loader.build({
      user: account({
        rollup: {
          deviceCount: 2,
          apiKeyCount: 1,
          totalSentSms: 940,
          minAppVersionCode: 17,
          computedAt: NOW,
        },
      }),
      settings,
      now: NOW,
      referenced: [],
    })
    expect(measured['stats.deviceCount']).toBe(2)
    expect(measured['stats.totalSentSms']).toBe(940)
    expect(measured['stats.hasOutdatedApp']).toBe(true)

    const unmeasured = await t.loader.build({
      user: account({ rollup: { deviceCount: 0, totalSentSms: 0 } }),
      settings,
      now: NOW,
      referenced: [],
    })
    expect(unmeasured['stats.deviceCount']).toBeUndefined()
    expect(unmeasured['stats.hasOutdatedApp']).toBeUndefined()
  })
})

describe('usage and subscription attributes', () => {
  it('uses the free-plan limit and the paid-plan overage allowance', async () => {
    const free = build({
      plan: { planName: 'free', monthlyLimit: 100 },
      smsCount: 50,
    })
    const freeContext = await free.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['usage.monthlyPercent'],
    })
    expect(freeContext['usage.monthlyPercent']).toBe(50)

    const paid = build({
      subscription: {
        status: 'past_due',
        cancelAtPeriodEnd: true,
        currentPeriodEnd: new Date('2026-10-07T12:00:00.000Z'),
        plan: { name: 'pro', monthlyPrice: 1499, monthlyLimit: 5000 },
      },
      smsCount: 5000,
    })
    const paidContext = await paid.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['usage.monthlyPercent'],
    })
    expect(paidContext['usage.monthlyPercent']).toBe(91)
    expect(paidContext['subscription.status']).toBe('past_due')
    expect(paidContext['subscription.cancelAtPeriodEnd']).toBe(true)
    expect(paidContext['subscription.daysUntilPeriodEnd']).toBe(10)
  })

  it('defaults an account without a subscription to free', async () => {
    const t = build()
    const context = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['subscription.planName'],
    })
    expect(context['subscription.planName']).toBe('free')
    expect(context['subscription.isPaid']).toBe(false)
    expect(context['subscription.status']).toBe('active')
  })
})

describe('sending permission attributes', () => {
  it('checks the latest failed message and its device only when requested', async () => {
    const t = build({
      lastSent: {
        status: 'failed',
        errorCode: 'PERMISSION_DENIED',
        failedAt: new Date('2026-09-27T09:30:00.000Z'),
        device: 'device-1',
      },
      device: { enabled: true },
    })
    const context = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['sending.needsSmsPermission'],
    })
    expect(context['sending.needsSmsPermission']).toBe(true)
    expect(context['sending.hoursSinceLastPermissionFailure']).toBe(2)
  })

  it('does not mark a never-sent account as blocked', async () => {
    const t = build()
    const context = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['sending.needsSmsPermission'],
    })
    expect(context['sending.needsSmsPermission']).toBeUndefined()
  })
})
