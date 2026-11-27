import { BillingNotificationsProcessor } from './billing-notifications.processor'
import { BillingNotificationType } from '../billing-notification-type'

const chain = (value: any) => {
  const c: any = {
    sort: jest.fn(() => c),
    select: jest.fn(() => c),
    lean: jest.fn().mockResolvedValue(value),
  }
  return c
}

describe('BillingNotificationsProcessor', () => {
  const savedInterval = process.env.DEFAULT_BILLING_INTERVAL
  beforeAll(() => {
    process.env.DEFAULT_BILLING_INTERVAL = 'yearly'
  })
  afterAll(() => {
    if (savedInterval === undefined) delete process.env.DEFAULT_BILLING_INTERVAL
    else process.env.DEFAULT_BILLING_INTERVAL = savedInterval
  })

  const userId = '507f1f77bcf86cd799439011'
  const now = new Date('2026-09-27T12:00:00Z')

  let mail: { sendTemplated: jest.Mock }
  let notifications: { createQueryBuilder: jest.Mock; updates: any[] }
  let users: { findOneBy: jest.Mock }
  let sentEmails: { findOne: jest.Mock; countDocuments: jest.Mock }
  let plans: { find: jest.Mock; createQueryBuilder: jest.Mock }
  let devices: { findOne: jest.Mock }
  let promotion: { getLivePromotion: jest.Mock }
  let processor: BillingNotificationsProcessor

  const job = (emailKey: string | undefined, meta: Record<string, any> = {}) =>
    ({
      data: {
        notificationId: 'n1',
        userId,
        type: BillingNotificationType.MONTHLY_LIMIT_REACHED,
        title: 'title',
        message: 'message',
        meta,
        createdAt: now,
        sendEmail: true,
        emailKey,
      },
    }) as any

  beforeEach(() => {
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] })
    mail = { sendTemplated: jest.fn().mockResolvedValue('sent') }
    const updates: any[] = []
    const updateBuilder: any = {
      update: jest.fn(() => updateBuilder),
      set: jest.fn((value) => {
        updateBuilder.value = value
        return updateBuilder
      }),
      where: jest.fn(() => updateBuilder),
      execute: jest.fn().mockImplementation(async () => {
        updates.push(updateBuilder.value)
        return { affected: 1 }
      }),
    }
    notifications = {
      createQueryBuilder: jest.fn(() => updateBuilder),
      updates,
    }
    users = {
      findOneBy: jest.fn().mockResolvedValue({ signupCountry: 'GB' }),
    }
    sentEmails = {
      findOne: jest.fn(() => chain(null)),
      countDocuments: jest.fn().mockResolvedValue(0),
    }
    plans = {
      find: jest.fn(() =>
        chain([
          { name: 'pro', monthlyLimit: 5000, deviceLimit: 5 },
          { name: 'scale', monthlyLimit: 25000, deviceLimit: 15 },
        ]),
      ),
      createQueryBuilder: jest.fn(() => {
        const builder: any = {
          where: jest.fn(() => builder),
          getMany: jest.fn(async () => plans.find().lean()),
        }
        return builder
      }),
    }
    devices = { findOne: jest.fn(() => chain({ name: 'Pixel\u0000 6a' })) }
    const dataSource = {
      query: jest.fn(async (sql: string, params: any[]) => {
        if (sql.includes('FROM sent_emails')) {
          if (sql.includes('COUNT(*)')) {
            return sentEmails.countDocuments({
              user: params[0],
              type: params[1],
              status: params[2],
              sentAt: { $gte: new Date(params[3]) },
            }).then((count: number) => [{ count }])
          }
          const result = await sentEmails
            .findOne({
              user: params[0],
              type: params[1],
              status: params[2],
              sentAt: { $gte: new Date(params[3]) },
            })
            .sort({ sentAt: -1 })
            .select('sentAt')
            .lean()
          return result?.sentAt ? [{ sentAt: result.sentAt }] : []
        }
        if (sql.includes('FROM devices')) {
          const result = await devices.findOne().sort().select().lean()
          return result ? [result] : []
        }
        return []
      }),
    }
    promotion = { getLivePromotion: jest.fn().mockResolvedValue(null) }
    processor = new BillingNotificationsProcessor(
      mail as any,
      notifications as any,
      users as any,
      plans as any,
      dataSource as any,
      promotion as any,
      { registerHandler: jest.fn() } as any,
    )
  })

  afterEach(() => jest.useRealTimers())

  const period = {
    monthlyPeriodStart: '2026-09-17T22:15:00.000Z',
    monthlyResetAt: '2026-10-17T22:15:00.000Z',
  }

  it('sends U2 with plan limits and the reset date', async () => {
    await processor.handleSend(
      job('U2', {
        processedSmsLastMonth: 300,
        monthlyLimit: 300,
        planName: 'free',
        ...period,
      }),
    )

    const sent = mail.sendTemplated.mock.calls[0][0]
    expect(sent).toMatchObject({
      key: 'U2',
      userId,
      meta: { billingNotificationId: 'n1' },
      vars: {
        used: '300',
        limit: '300',
        proMonthlyLimit: '5,000',
        proDeviceLimit: '5',
        usageLabel: 'Messages in this billing period',
        upgradeUrl:
          'https://app.textbee.dev/checkout/pro?billingInterval=yearly&from=email&ref=U2',
        scaleUpgradeUrl:
          'https://app.textbee.dev/checkout/scale?billingInterval=yearly&from=email&ref=U2',
        billingUrl:
          'https://app.textbee.dev/dashboard/account/billing?from=email&ref=U2',
        resetDate: '17 October at 22:15 UTC',
      },
    })
    expect(notifications.updates[0]).toMatchObject({
      lastEmailKey: 'U2',
      lastEmailAttemptAt: now,
      lastEmailResult: 'sent',
      lastEmailSentAt: now,
    })
    expect(notifications.updates[0].sentEmailCount).toBeInstanceOf(Function)
  })

  describe('promotion values', () => {
    const promoKeys = [
      'promoLabel',
      'promoPercent',
      'promoEndsOn',
      'proSalePrice',
      'proSaleYearlyPrice',
      'proSaleYearlyMonthly',
      'scaleSalePrice',
      'scaleSaleYearlyPrice',
      'scaleSaleYearlyMonthly',
    ]
    const pricedPlans = [
      {
        name: 'pro',
        monthlyLimit: 5000,
        deviceLimit: 5,
        monthlyPrice: 1000,
        yearlyPrice: 9000,
        polarMonthlyProductId: 'prod_pro_m',
        polarYearlyProductId: 'prod_pro_y',
      },
      {
        name: 'scale',
        monthlyLimit: 25000,
        deviceLimit: 15,
        monthlyPrice: 2000,
        yearlyPrice: 18000,
        polarMonthlyProductId: 'prod_scale_m',
        polarYearlyProductId: 'prod_scale_y',
      },
    ]
    const live = (
      products: string[] = [],
      over: Record<string, unknown> = {},
    ) => ({
      discount: {
        id: 'disc_test_1',
        name: 'Spring offer',
        type: 'percentage',
        basis_points: 2000,
        duration: 'forever',
        starts_at: null,
        // 06:59 UTC is still the previous day in Los Angeles.
        ends_at: '2030-04-01T06:59:59Z',
        max_redemptions: null,
        redemptions_count: 0,
        products: products.map((id) => ({ id })),
        ...over,
      },
    })

    it.each(['U2', 'U5', 'U6_paid'])(
      'sets every promotion value to an empty string on %s when none is live',
      async (key) => {
        await processor.handleSend(job(key, { planName: 'free', ...period }))

        const vars = mail.sendTemplated.mock.calls[0][0].vars
        for (const k of promoKeys) expect(vars[k]).toBe('')
      },
    )

    it('fills the label, percent, end date and sale prices while a promotion is live', async () => {
      plans.find.mockImplementation(() => chain(pricedPlans))
      promotion.getLivePromotion.mockResolvedValue(live())

      await processor.handleSend(job('U2', { planName: 'free', ...period }))

      expect(mail.sendTemplated.mock.calls[0][0].vars).toMatchObject({
        promoLabel: 'Spring offer',
        promoPercent: '20',
        promoEndsOn: 'March 31',
        proPrice: '$10.00',
        proSalePrice: '$8.00',
        proSaleYearlyPrice: '$72.00',
        proSaleYearlyMonthly: '$6.00',
        scaleSalePrice: '$16.00',
        scaleSaleYearlyPrice: '$144.00',
        scaleSaleYearlyMonthly: '$12.00',
      })
    })

    it('leaves an uncovered interval empty', async () => {
      plans.find.mockImplementation(() => chain(pricedPlans))
      promotion.getLivePromotion.mockResolvedValue(
        live(['prod_pro_y', 'prod_scale_y']),
      )

      await processor.handleSend(job('U2', { planName: 'free', ...period }))

      expect(mail.sendTemplated.mock.calls[0][0].vars).toMatchObject({
        promoPercent: '20',
        proSalePrice: '',
        proSaleYearlyPrice: '$72.00',
        scaleSalePrice: '',
      })
    })

    it.each([
      ['a paid plan template', 'U2_paid', live()],
      [
        'a repeating discount',
        'U2',
        live([], { duration: 'repeating', duration_in_months: 3 }),
      ],
      ['a one time discount', 'U2', live([], { duration: 'once' })],
      ['Pro yearly not covered', 'U2', live(['prod_pro_m', 'prod_scale_y'])],
      ['no end date', 'U2', live([], { ends_at: null })],
    ])(
      'leaves every promotion value empty for %s',
      async (_label, key, promo) => {
        plans.find.mockImplementation(() => chain(pricedPlans))
        promotion.getLivePromotion.mockResolvedValue(promo)

        await processor.handleSend(job(key, { planName: 'pro', ...period }))

        const vars = mail.sendTemplated.mock.calls[0][0].vars
        for (const k of promoKeys) expect(vars[k]).toBe('')
      },
    )

    it('fills Pro values and leaves Scale empty when Scale is not covered', async () => {
      plans.find.mockImplementation(() => chain(pricedPlans))
      promotion.getLivePromotion.mockResolvedValue(
        live(['prod_pro_m', 'prod_pro_y']),
      )

      await processor.handleSend(job('U2', { planName: 'free', ...period }))

      expect(mail.sendTemplated.mock.calls[0][0].vars).toMatchObject({
        promoPercent: '20',
        proSaleYearlyPrice: '$72.00',
        scaleSalePrice: '',
        scaleSaleYearlyPrice: '',
        scaleSaleYearlyMonthly: '',
      })
    })

    it('shows nothing when the promotion does not cover Pro', async () => {
      plans.find.mockImplementation(() => chain(pricedPlans))
      promotion.getLivePromotion.mockResolvedValue(live(['prod_scale_y']))

      await processor.handleSend(job('U2', { planName: 'free', ...period }))

      const vars = mail.sendTemplated.mock.calls[0][0].vars
      for (const k of promoKeys) expect(vars[k]).toBe('')
    })
  })

  it('names the paid plan and its headroom', async () => {
    await processor.handleSend(
      job('U1_paid', {
        processedSmsLastMonth: 4100,
        monthlyLimit: 5000,
        planName: 'pro',
      }),
    )

    expect(mail.sendTemplated.mock.calls[0][0].vars).toMatchObject({
      planName: 'Pro',
      used: '4,100',
      limit: '5,000',
      left: '900',
      headroomPercent: '10%',
    })
  })

  it('adds local midnight for a single time zone country', async () => {
    await processor.handleSend(
      job('U4', { processedSmsToday: 50, dailyLimit: 50, planName: 'free' }),
    )

    expect(mail.sendTemplated.mock.calls[0][0].vars).toMatchObject({
      used: '50',
      limit: '50',
      localMidnight: '01:00',
      usageLabel: 'Messages used today',
    })
  })

  it('fills the batch size version of U5', async () => {
    await processor.handleSend(job('U5', { attempted: 120, bulkSendLimit: 50 }))

    expect(mail.sendTemplated.mock.calls[0][0].vars).toMatchObject({
      attempted: '120',
      bulkLimit: '50',
      roomLeft: '',
      roomWindow: '',
      roomResetNote: '',
    })
  })

  it.each([
    ['daily', 1, '1 message', 'left today', 'midnight UTC'],
    [
      'monthly',
      10,
      '10 messages',
      'left in your monthly allowance',
      'your allowance resets on 17 October at 22:15 UTC',
    ],
  ])(
    'fills the %s room version of U5',
    async (roomWindow, roomLeft, left, windowText, note) => {
      await processor.handleSend(
        job('U5', {
          attempted: 5,
          bulkSendLimit: 50,
          roomWindow,
          roomLeft,
          ...period,
        }),
      )

      expect(mail.sendTemplated.mock.calls[0][0].vars).toMatchObject({
        attempted: '5',
        bulkLimit: '',
        roomLeft: left,
        roomWindow: windowText,
        roomResetNote: note,
      })
    },
  )

  it('gives U1 the reset date', async () => {
    await processor.handleSend(
      job('U1', {
        processedSmsLastMonth: 250,
        monthlyLimit: 300,
        planName: 'free',
        ...period,
      }),
    )

    expect(mail.sendTemplated.mock.calls[0][0].vars).toMatchObject({
      used: '250',
      left: '50',
      resetDate: '17 October at 22:15 UTC',
    })
  })

  it('leaves the reset date unset for a notice without a period', async () => {
    await processor.handleSend(
      job('U5', { attempted: 5, roomWindow: 'monthly', roomLeft: 10 }),
    )

    const vars = mail.sendTemplated.mock.calls[0][0].vars
    expect(vars.roomResetNote).toBeUndefined()
  })

  it('caps U2 once per billing period', async () => {
    const lastSent = new Date('2026-09-20T08:00:00Z')
    sentEmails.findOne.mockImplementation(() => chain({ sentAt: lastSent }))

    await processor.handleSend(job('U2', { ...period }))

    expect(mail.sendTemplated).not.toHaveBeenCalled()
    expect(sentEmails.findOne.mock.calls[0][0].sentAt.$gte).toEqual(
      new Date(period.monthlyPeriodStart),
    )
  })

  it('sends U2 again in a new billing period inside 30 days', async () => {
    // Sent 12 days ago in the previous period; this period started 10 days ago.
    sentEmails.findOne.mockImplementation((filter: any) =>
      chain(
        filter.sentAt.$gte <= new Date('2026-09-15T12:00:00Z')
          ? { sentAt: new Date('2026-09-15T12:00:00Z') }
          : null,
      ),
    )

    await processor.handleSend(
      job('U2', {
        processedSmsLastMonth: 300,
        monthlyLimit: 300,
        planName: 'free',
        monthlyPeriodStart: '2026-09-17T12:00:00.000Z',
        monthlyResetAt: '2026-10-17T12:00:00.000Z',
      }),
    )

    expect(mail.sendTemplated).toHaveBeenCalledTimes(1)
  })

  it('shares the U5 window between both versions', async () => {
    const lastSent = new Date(now.getTime() - 2 * 86400000)
    sentEmails.findOne.mockImplementation(() => chain({ sentAt: lastSent }))

    await processor.handleSend(
      job('U5', { attempted: 5, roomWindow: 'daily', roomLeft: 1 }),
    )

    expect(mail.sendTemplated).not.toHaveBeenCalled()
    expect(sentEmails.findOne.mock.calls[0][0]).toMatchObject({
      type: 'U5',
      status: 'sent',
    })
  })

  it('cleans the device name for U6', async () => {
    await processor.handleSend(job('U6', { deviceLimit: 1, planName: 'free' }))

    expect(mail.sendTemplated.mock.calls[0][0].vars.deviceName).toBe('Pixel 6a')
  })

  it('falls back to "your phone" without a named device', async () => {
    devices.findOne.mockImplementation(() => chain(null))

    await processor.handleSend(job('U6', { planName: 'free' }))

    expect(mail.sendTemplated.mock.calls[0][0].vars.deviceName).toBe(
      'your phone',
    )
  })

  it.each([
    ['U2', 30],
    ['U6_paid', 30],
    ['U3', 7],
    ['U5', 7],
  ])(
    'skips %s already sent in the last %i days and records when',
    async (key, days) => {
      const lastSent = new Date(now.getTime() - 86400000)
      sentEmails.findOne.mockImplementation(() => chain({ sentAt: lastSent }))

      await processor.handleSend(job(key, {}))

      expect(mail.sendTemplated).not.toHaveBeenCalled()
      const filter = sentEmails.findOne.mock.calls[0][0]
      expect(filter).toMatchObject({ type: key, status: 'sent' })
      expect(now.getTime() - filter.sentAt.$gte.getTime()).toBe(days * 86400000)
      expect(notifications.updates[0]).toMatchObject({
        lastEmailKey: key,
        lastEmailAttemptAt: lastSent,
        lastEmailResult: 'skipped',
      })
    },
  )

  it('sends U4 at most three times in 90 days', async () => {
    sentEmails.countDocuments.mockResolvedValue(3)

    await processor.handleSend(job('U4', {}))

    expect(mail.sendTemplated).not.toHaveBeenCalled()
    const filter = sentEmails.countDocuments.mock.calls[0][0]
    expect(now.getTime() - filter.sentAt.$gte.getTime()).toBe(90 * 86400000)
  })

  it('sends U4 when two went out in 90 days and none this week', async () => {
    sentEmails.countDocuments.mockResolvedValue(2)

    await processor.handleSend(
      job('U4', { processedSmsToday: 50, dailyLimit: 50 }),
    )

    expect(mail.sendTemplated).toHaveBeenCalledTimes(1)
  })

  it('drops a job without a template key', async () => {
    await processor.handleSend(job(undefined))

    expect(mail.sendTemplated).not.toHaveBeenCalled()
  })

  it.each(['skipped', 'failed'])(
    'records a %s attempt without marking the notice as emailed',
    async (result) => {
      mail.sendTemplated.mockResolvedValue(result)

      await processor.handleSend(
        job('U5', { attempted: 120, bulkSendLimit: 50 }),
      )

      expect(notifications.updates[0]).toMatchObject({
        lastEmailKey: 'U5',
        lastEmailAttemptAt: now,
        lastEmailResult: result,
      })
    },
  )
})
