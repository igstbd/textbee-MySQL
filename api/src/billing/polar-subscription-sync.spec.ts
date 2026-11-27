import { Types } from 'mongoose'
import { BillingService, PolarSubscriptionSync } from './billing.service'
import { decideSync, snapshotHasEnded } from './polar-subscription-sync'

// A small in-memory stand-in for the subscriptions collection, enough for the
// queries switchPlan runs, so event sequences can be replayed against it. It
// enforces the unique { polarSubscriptionId, plan } index like Mongo does.

type Row = Record<string, any>

const same = (a: unknown, b: unknown) => String(a) === String(b)

const isMissing = (value: unknown) => value === null || value === undefined

function matches(row: Row, query: Row): boolean {
  return Object.entries(query).every(([field, condition]) => {
    if (field === '$or') return condition.some((branch: Row) => matches(row, branch))
    const value = row[field]
    if (condition === null) return isMissing(value)
    if (
      condition &&
      typeof condition === 'object' &&
      !(condition instanceof Types.ObjectId) &&
      !(condition instanceof Date)
    ) {
      if (condition._type === 'in') {
        return condition._value.some((item: unknown) => same(value, item))
      }
      if ('$ne' in condition) return !same(value, condition.$ne)
      if ('$lte' in condition) return !isMissing(value) && value <= condition.$lte
      if ('$in' in condition) {
        return condition.$in.some((x: unknown) =>
          x === null ? isMissing(value) : same(value, x),
        )
      }
      if ('$nin' in condition) {
        return !condition.$nin.some((x: unknown) =>
          x === null ? isMissing(value) : same(value, x),
        )
      }
      throw new Error(`fake model: unsupported condition on ${field}`)
    }
    return !isMissing(value) && same(value, condition)
  })
}

function apply(row: Row, update: Row) {
  Object.assign(row, update.$set ?? {})
  for (const [field, value] of Object.entries(update.$max ?? {})) {
    if (isMissing(row[field]) || (value as any) > row[field]) row[field] = value
  }
  for (const field of Object.keys(update.$unset ?? {})) delete row[field]
}

class FakeSubscriptionRepository {
  rows: Row[] = []
  ignoreNextUpdate = false

  seed(...rows: Row[]) {
    for (const row of rows) this.rows.push({ _id: new Types.ObjectId(), ...row })
    return this
  }

  private checkUnique(candidate: Row) {
    if (typeof candidate.polarSubscriptionId !== 'string') return
    const clash = this.rows.find(
      (row) =>
        row !== candidate &&
        row.polarSubscriptionId === candidate.polarSubscriptionId &&
        same(row.plan, candidate.plan),
    )
    if (clash) {
      throw Object.assign(new Error('E11000 duplicate key'), {
        code: 11000,
        keyPattern: { polarSubscriptionId: 1, plan: 1 },
      })
    }
  }

  findBy(query: Row) {
    return Promise.resolve(
      this.rows.filter((row) => matches(row, query)).map((row) => ({ ...row })),
    )
  }

  findOneBy(query: Row) {
    const row = this.rows.find((candidate) => matches(candidate, query))
    return Promise.resolve(row ? { ...row } : null)
  }

  async save(entity: Row) {
    const existing = this.rows.find(
      (row) =>
        String(row._id) === String(entity._id) ||
        (entity.polarSubscriptionId &&
          row.polarSubscriptionId === entity.polarSubscriptionId &&
          same(row.plan, entity.plan)),
    )
    const persisted = existing ?? { ...entity }
    if (existing) Object.assign(existing, { ...entity, _id: existing._id })
    else this.rows.push(persisted)
    this.checkUnique(persisted)
    return { ...persisted }
  }

  async update(criteria: Row, fields: Row) {
    const rows = this.rows.filter((row) => matches(row, criteria))
    rows.forEach((row) => Object.assign(row, fields))
    return { affected: rows.length }
  }

  createQueryBuilder() {
    return new FakeSubscriptionQueryBuilder(this)
  }

  active(user: unknown) {
    return this.rows.filter((row) => row.isActive && same(row.user, user))
  }
}

class FakeSubscriptionQueryBuilder {
  private clauses: { sql: string; params: Row }[] = []
  private updates: Row = {}
  private mode: 'select' | 'update' = 'select'

  constructor(private readonly repository: FakeSubscriptionRepository) {}

  where(sql: string, params: Row = {}) {
    this.clauses = [{ sql, params }]
    return this
  }

  andWhere(sql: string, params: Row = {}) {
    this.clauses.push({ sql, params })
    return this
  }

  orderBy() {
    return this
  }

  addOrderBy() {
    return this
  }

  update() {
    this.mode = 'update'
    return this
  }

  set(fields: Row) {
    this.updates = fields
    return this
  }

  clone() {
    const clone = new FakeSubscriptionQueryBuilder(this.repository)
    clone.clauses = this.clauses.map((clause) => ({ ...clause }))
    clone.updates = { ...this.updates }
    clone.mode = this.mode
    return clone
  }

  async getMany() {
    return this.repository.rows
      .filter((row) => this.matchesClauses(row))
      .map((row) => ({ ...row }))
  }

  async getOne() {
    return (await this.getMany())[0] ?? null
  }

  async execute() {
    if (this.repository.ignoreNextUpdate) {
      this.repository.ignoreNextUpdate = false
      return { affected: 0 }
    }
    const rows = this.repository.rows.filter((row) => this.matchesClauses(row))
    rows.forEach((row) => Object.assign(row, this.updates))
    return { affected: rows.length }
  }

  private matchesClauses(row: Row) {
    return this.clauses.every(({ sql, params }) => {
      const conditions = sql
        .replace(/^\((.*)\)$/s, '$1')
        .split(/\s+AND\s+/i)
        .map((condition) => condition.trim().replace(/^\((.*)\)$/s, '$1'))
      const results = conditions.map((condition) =>
        this.matchesCondition(row, condition, params),
      )
      return results.every(Boolean)
    })
  }

  private matchesCondition(row: Row, condition: string, params: Row) {
    const alternatives = condition.split(/\s+OR\s+/i)
    if (alternatives.length > 1) {
      return alternatives.some((part) => this.matchesCondition(row, part.trim(), params))
    }
    const field = condition.match(/(?:subscription\.)?([a-zA-Z_]+)\s+/)?.[1]
    if (!field) throw new Error(`fake repository: unsupported SQL condition ${condition}`)
    const key = ({
      id: '_id',
      user_id: 'user',
      is_active: 'isActive',
      polar_subscription_id: 'polarSubscriptionId',
      polar_ended_at: 'polarEndedAt',
      polar_event_at: 'polarEventAt',
    } as Record<string, string>)[field] ?? field
    const value = row[key]
    if (/IS NOT NULL/i.test(condition)) return !isMissing(value)
    if (/IS NULL/i.test(condition)) return isMissing(value)

    const inMatch = condition.match(/(?:NOT\s+)?IN\s+\(:\.\.\.([a-zA-Z]+)\)/i)
    if (inMatch) {
      const selected = params[inMatch[1]] as unknown[]
      const included = selected.some((item) => same(value, item))
      return /NOT\s+IN/i.test(condition) ? !included : included
    }
    const operator = condition.match(/(?:!=|<>|<=|>=|=|<|>)/)?.[0]
    if (!operator) throw new Error(`fake repository: unsupported SQL condition ${condition}`)
    let expected: any = condition.split(operator).pop()!.trim()
    if (expected.startsWith(':')) expected = params[expected.slice(1)]
    else if (expected === '1') expected = true
    else if (expected === '0') expected = false
    switch (operator) {
      case '!=':
      case '<>':
        return !same(value, expected)
      case '<=':
        return value <= expected
      case '>=':
        return value >= expected
      case '<':
        return value < expected
      case '>':
        return value > expected
      default:
        return same(value, expected)
    }
  }
}

const t = (iso: string) => new Date(iso)
const now = new Date()
const past = (days: number) => new Date(now.getTime() - days * 86400000)

describe('decideSync', () => {
  const row = (fields: Record<string, any> = {}) => ({ plan: 'pro', isActive: true, ...fields })

  it.each([
    ['a revoke, whatever the status', { revoked: true, status: 'past_due' }],
    ['a canceled status', { status: 'canceled' }],
    ['an expired incomplete status', { status: 'incomplete_expired' }],
    ['an end time that passed', { status: 'active', endedAt: past(1) }],
  ])('ends on %s', (_label, snapshot) => {
    expect(decideSync({ snapshot, rows: [row()], now }).action).toBe('end')
  })

  it.each([
    ['active', { status: 'active' }],
    ['past due, while Polar retries the card', { status: 'past_due' }],
    ['trialing', { status: 'trialing' }],
    ['unpaid, while the card can still be fixed', { status: 'unpaid' }],
    ['scheduled to cancel', { status: 'active', endedAt: null }],
  ])('keeps access when %s', (_label, snapshot) => {
    expect(snapshotHasEnded(snapshot, now)).toBe(false)
  })

  it('never revives an ended subscription', () => {
    for (const ended of [row({ polarEndedAt: past(1), isActive: false }), row({ status: 'canceled' })]) {
      expect(decideSync({ snapshot: { status: 'active' }, rows: [ended], now })).toEqual({
        action: 'ignore',
        reason: 'ended',
      })
    }
  })

  it('ignores an event older than the newest one applied', () => {
    const rows = [row({ polarEventAt: t('2031-10-04T10:00:00Z') })]
    expect(
      decideSync({ snapshot: { status: 'active', modifiedAt: t('2031-10-04T09:59:59Z') }, rows, now }),
    ).toEqual({ action: 'ignore', reason: 'stale' })
    expect(
      decideSync({ snapshot: { status: 'active', modifiedAt: t('2031-10-04T10:00:00Z') }, rows, now }).action,
    ).toBe('activate')
  })

  it('never lets an event without a time override one that has one', () => {
    const rows = [row({ polarEventAt: t('2031-10-04T10:00:00Z') })]
    expect(decideSync({ snapshot: { status: 'active', modifiedAt: null }, rows, now })).toEqual({
      action: 'ignore',
      reason: 'stale',
    })
    expect(decideSync({ snapshot: { status: 'active' }, rows: [row()], now }).action).toBe('activate')
    expect(decideSync({ snapshot: { status: 'canceled' }, rows, now }).action).toBe('end')
  })

  it('keeps the plan of a row that already holds the product', () => {
    const rows = [row({ plan: 'custom0', polarProductId: 'prod_pro_y' })]
    expect(decideSync({ snapshot: { status: 'active', productId: 'prod_pro_y' }, rows, now })).toEqual({
      action: 'activate',
      keepPlan: 'custom0',
    })
    expect(decideSync({ snapshot: { status: 'active', productId: 'prod_scale_y' }, rows, now })).toEqual({
      action: 'activate',
    })
  })
})

describe('BillingService.switchPlan - Polar event sequences', () => {
  const userId = '507f1f77bcf86cd799439011'
  const plans = [
    { _id: '507f1f77bcf86cd799439012', name: 'pro', polarMonthlyProductId: 'prod_pro_m', polarYearlyProductId: 'prod_pro_y' },
    { _id: '507f1f77bcf86cd799439013', name: 'scale', polarMonthlyProductId: 'prod_scale_m', polarYearlyProductId: 'prod_scale_y' },
    { _id: '507f1f77bcf86cd799439014', name: 'custom0' },
  ]
  const plan = (name: string) => plans.find((p) => p.name === name)!
  const planModel = {
    findOneBy: jest.fn(async (query: any) =>
      plans.find((p) => p.name === query.name || p._id === query._id) ?? null,
    ),
    createQueryBuilder: jest.fn(() => {
      const filters: string[] = []
      const params: Row = {}
      const query = {
        where: jest.fn((sql: string, values: Row = {}) => {
          filters.push(sql)
          Object.assign(params, values)
          return query
        }),
        orWhere: jest.fn((sql: string, values: Row = {}) => {
          filters.push(sql)
          Object.assign(params, values)
          return query
        }),
        getOne: jest.fn(async () => plans.find((candidate) =>
          candidate.polarMonthlyProductId === params.productId ||
          candidate.polarYearlyProductId === params.productId,
        ) ?? null),
      }
      return query
    }),
  }
  let subs: FakeSubscriptionRepository
  let service: BillingService

  const event = (fields: Partial<PolarSubscriptionSync> = {}): PolarSubscriptionSync => ({
    userId,
    newPlanPolarProductId: 'prod_pro_m',
    status: 'active',
    amount: 1499,
    currency: 'usd',
    recurringInterval: 'month',
    polarSubscriptionId: 'sub_A',
    polarCustomerId: 'cus_1',
    cancelAtPeriodEnd: false,
    subscriptionStartDate: t('2031-08-13T04:12:41Z'),
    currentPeriodStart: t('2031-09-13T04:12:41Z'),
    currentPeriodEnd: t('2031-10-13T04:12:41Z'),
    modifiedAt: t('2031-09-13T06:37:00Z'),
    ...fields,
  })
  const revoked = (fields: Partial<PolarSubscriptionSync> = {}) =>
    event({ status: 'canceled', endedAt: t('2031-10-04T09:41:17Z'), modifiedAt: t('2031-10-04T09:41:18Z'), revoked: true, ...fields })
  const activeRows = () => subs.active(userId)
  const rowsOf = (id: string) => subs.rows.filter((r) => r.polarSubscriptionId === id)

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined)
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    subs = new FakeSubscriptionRepository()
    service = new BillingService(
      planModel as any,
      subs as any,
      { findOneBy: jest.fn().mockResolvedValue(null) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { markMilestone: jest.fn().mockResolvedValue(false) } as any,
      { purchase: jest.fn() } as any,
      {} as any,
      { getLivePromotion: async () => null } as any,
    )
  })

  afterEach(() => jest.restoreAllMocks())

  it('creates one active row from created, active and updated in any order', async () => {
    await service.switchPlan(event({ modifiedAt: t('2031-08-13T06:36:05Z') }))
    await service.switchPlan(event({ modifiedAt: t('2031-08-13T06:36:03Z') }))
    await service.switchPlan(event({ modifiedAt: t('2031-08-13T06:36:04Z') }))

    expect(subs.rows).toHaveLength(1)
    expect(activeRows()).toHaveLength(1)
    expect(subs.rows[0]).toMatchObject({ polarProductId: 'prod_pro_m', polarEventAt: t('2031-08-13T06:36:05Z') })
  })

  it('stores the discount of the subscription and clears it when removed', async () => {
    await service.switchPlan(event({ discountId: 'disc_test_1' }))
    expect(subs.rows[0].discountId).toBe('disc_test_1')

    await service.switchPlan(event({ discountId: null, modifiedAt: t('2031-09-14T00:00:00Z') }))
    expect(subs.rows[0].discountId).toBeNull()
  })

  it('keeps one row when the same events race each other', async () => {
    await Promise.all([service.switchPlan(event()), service.switchPlan(event()), service.switchPlan(event())])

    expect(subs.rows).toHaveLength(1)
    expect(activeRows()).toHaveLength(1)
  })

  it('stays ended when a canceled update arrives after the revoke', async () => {
    await service.switchPlan(event())
    await service.switchPlan(revoked())
    await service.switchPlan(event({ status: 'canceled', endedAt: t('2031-10-04T09:41:17Z'), modifiedAt: t('2031-10-04T09:41:52Z') }))

    expect(activeRows()).toHaveLength(0)
    expect(subs.rows[0]).toMatchObject({ status: 'canceled', polarEndedAt: t('2031-10-04T09:41:17Z'), subscriptionEndDate: t('2031-10-04T09:41:17Z') })
  })

  it('stays ended when an older active update arrives after the revoke', async () => {
    await service.switchPlan(event())
    await service.switchPlan(revoked())
    await service.switchPlan(event({ status: 'past_due', modifiedAt: t('2031-10-04T10:05:00Z') }))

    expect(activeRows()).toHaveLength(0)
  })

  it('ends on an update that carries the end before the revoke arrives', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ status: 'canceled', endedAt: t('2031-10-04T09:41:17Z'), modifiedAt: t('2031-10-04T09:41:18Z') }))

    expect(activeRows()).toHaveLength(0)
  })

  it('keeps access while past due', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ status: 'past_due', modifiedAt: t('2031-09-13T06:37:25Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].status).toBe('past_due')
  })

  it('keeps access until a scheduled cancellation ends, and clears it on uncancel', async () => {
    await service.switchPlan(event())
    subs.rows[0].churnCause = 'customer'
    await service.switchPlan(event({ cancelAtPeriodEnd: true, endsAt: t('2031-10-13T04:12:41Z'), modifiedAt: t('2031-09-20T00:00:00Z') }))
    expect(activeRows()[0]).toMatchObject({ cancelAtPeriodEnd: true, subscriptionEndDate: t('2031-10-13T04:12:41Z'), churnCause: 'customer' })

    await service.switchPlan(event({ cancelAtPeriodEnd: false, modifiedAt: t('2031-09-21T00:00:00Z') }))
    expect(activeRows()[0]).toMatchObject({ cancelAtPeriodEnd: false, subscriptionEndDate: null })
    expect(activeRows()[0].churnCause).toBeNull()
  })

  it('moves Pro to Scale on the same subscription and keeps the Pro row as history', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
    expect(activeRows()[0].status).toBe('active')
    expect(rowsOf('sub_A')).toHaveLength(2)
    // The subscription start, and so the billing period, does not move.
    expect(activeRows()[0].subscriptionStartDate).toEqual(t('2031-08-13T04:12:41Z'))
  })

  it('marks the row a plan change leaves behind as replaced', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))

    const pro = rowsOf('sub_A').find((r) => same(r.plan, plan('pro')._id))
    expect(pro).toMatchObject({ isActive: false, status: 'replaced' })
    expect(pro.subscriptionEndDate).toBeInstanceOf(Date)
  })

  it('keeps the replaced status on history when the subscription ends', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    await service.switchPlan(revoked({ newPlanPolarProductId: 'prod_scale_m' }))

    const status = (name: string) => rowsOf('sub_A').find((r) => same(r.plan, plan(name)._id)).status
    expect(status('pro')).toBe('replaced')
    expect(status('scale')).toBe('canceled')
    expect(rowsOf('sub_A').every((r) => r.polarEndedAt)).toBe(true)
  })

  it('clears the end cause of a row a plan change replaces', async () => {
    await service.switchPlan(event({ cancelAtPeriodEnd: true }))
    subs.rows[0].churnCause = 'customer'
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))

    expect(rowsOf('sub_A').find((r) => !r.isActive).churnCause).toBeNull()
  })

  it('keeps the newer plan when an older event of the same subscription races it', async () => {
    await service.switchPlan(event())
    const stale = await subs.findBy({ polarSubscriptionId: 'sub_A' })
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    jest.spyOn(subs, 'findBy').mockResolvedValueOnce(stale)

    await service.switchPlan(event({ modifiedAt: t('2031-09-19T00:00:00Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
    expect(rowsOf('sub_A').find((r) => same(r.plan, plan('pro')._id)).status).toBe('replaced')
  })

  it('keeps the newer plan when an older event passed its checks before the newer one wrote', async () => {
    await service.switchPlan(event())
    const stale = await subs.findBy({ polarSubscriptionId: 'sub_A' })
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    jest.spyOn(subs, 'findBy').mockResolvedValueOnce(stale).mockResolvedValueOnce(stale)

    await service.switchPlan(event({ modifiedAt: t('2031-09-19T00:00:00Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
    expect(rowsOf('sub_A').find((r) => same(r.plan, plan('pro')._id))).toMatchObject({ status: 'replaced', subscriptionEndDate: expect.any(Date) })
  })

  it('keeps the row of this event when two live rows have no event time', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('pro')._id, isActive: true, status: 'active', polarSubscriptionId: 'sub_A', polarProductId: 'prod_pro_m' })
    // A concurrent writer reactivates the Pro row right after the history step.
    subs.ignoreNextUpdate = true

    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: null }))

    expect(activeRows()).toHaveLength(1)
    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
  })

  it('marks the old plan replaced on a plan change of an outranked subscription', async () => {
    await service.switchPlan(event({ polarSubscriptionId: 'sub_new', newPlanPolarProductId: 'prod_scale_m', subscriptionStartDate: t('2031-06-13T00:00:00Z') }))
    await service.switchPlan(event({ polarSubscriptionId: 'sub_old', subscriptionStartDate: t('2030-02-15T00:00:00Z') }))
    await service.switchPlan(event({ polarSubscriptionId: 'sub_old', newPlanPolarProductId: 'prod_scale_y', subscriptionStartDate: t('2030-02-15T00:00:00Z'), modifiedAt: t('2031-09-20T00:00:00Z') }))

    expect(activeRows()[0].polarSubscriptionId).toBe('sub_new')
    const old = (name: string) => rowsOf('sub_old').find((r) => same(r.plan, plan(name)._id))
    expect(old('pro')).toMatchObject({ isActive: false, status: 'replaced' })
    expect(old('scale')).toMatchObject({ isActive: false, status: 'active' })
  })

  it('marks a row set outside Polar as replaced by a purchase', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: true, status: 'active' })

    await service.switchPlan(event())

    expect(subs.rows.find((r) => !r.polarSubscriptionId)).toMatchObject({ isActive: false, status: 'replaced' })
  })

  it('hands over to the current plan of the other subscription, not to its replaced row', async () => {
    const old = { polarSubscriptionId: 'sub_old', subscriptionStartDate: t('2030-02-15T00:00:00Z'), modifiedAt: null }
    await service.switchPlan(event(old))
    await service.switchPlan(event({ ...old, newPlanPolarProductId: 'prod_scale_m' }))
    await service.switchPlan(event({ polarSubscriptionId: 'sub_new', subscriptionStartDate: t('2031-06-13T00:00:00Z') }))
    await service.switchPlan(revoked({ polarSubscriptionId: 'sub_new' }))

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].polarSubscriptionId).toBe('sub_old')
    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
  })

  it('ignores a late event that still carries the old product', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    await service.switchPlan(event({ modifiedAt: t('2031-09-19T23:59:00Z') }))

    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
  })

  it('moves back from Scale to Pro on the existing Pro row', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    await service.switchPlan(event({ modifiedAt: t('2031-09-25T00:00:00Z') }))

    expect(rowsOf('sub_A')).toHaveLength(2)
    expect(String(activeRows()[0].plan)).toBe(String(plan('pro')._id))
    expect(activeRows()[0]).toMatchObject({ status: 'active', subscriptionEndDate: null })
    expect(rowsOf('sub_A').find((r) => !r.isActive).status).toBe('replaced')
  })

  it('changes monthly to yearly on the same row', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_pro_y', recurringInterval: 'year', amount: 14999, modifiedAt: t('2031-09-20T00:00:00Z') }))

    expect(subs.rows).toHaveLength(1)
    expect(activeRows()[0]).toMatchObject({ recurringInterval: 'year', polarProductId: 'prod_pro_y', amount: 14999 })
  })

  it('changes monthly Pro to yearly Scale', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_y', recurringInterval: 'year', modifiedAt: t('2031-09-20T00:00:00Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0]).toMatchObject({ recurringInterval: 'year', polarProductId: 'prod_scale_y' })
    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
  })

  it('gives a new purchase its own row that late events of the old one cannot touch', async () => {
    await service.switchPlan(event())
    await service.switchPlan(revoked())
    await service.switchPlan(event({ polarSubscriptionId: 'sub_B', subscriptionStartDate: t('2031-10-05T00:00:00Z'), modifiedAt: t('2031-10-05T00:00:01Z') }))
    await service.switchPlan(event({ status: 'canceled', modifiedAt: t('2031-10-04T09:41:52Z') }))
    await service.switchPlan(revoked())

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].polarSubscriptionId).toBe('sub_B')
  })

  it('records an end that arrives before the start, so the start cannot revive it', async () => {
    await service.switchPlan(revoked())
    await service.switchPlan(event({ modifiedAt: t('2031-08-13T06:36:05Z') }))

    expect(activeRows()).toHaveLength(0)
    expect(rowsOf('sub_A')).toHaveLength(1)
    expect(rowsOf('sub_A')[0]).toMatchObject({ isActive: false, polarEndedAt: t('2031-10-04T09:41:17Z') })
  })

  it('ends a row stored before ids were kept, and links it', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('pro')._id, isActive: true, status: 'active', subscriptionStartDate: t('2031-08-13T04:13:05Z') })

    await service.switchPlan(revoked())

    expect(activeRows()).toHaveLength(0)
    expect(subs.rows).toHaveLength(1)
    expect(subs.rows[0]).toMatchObject({ polarSubscriptionId: 'sub_A', polarEndedAt: t('2031-10-04T09:41:17Z') })
  })

  it('replaces a plan set by hand when the user buys one', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: true, assignedBy: 'admin@example.com' })

    await service.switchPlan(event())

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].polarSubscriptionId).toBe('sub_A')
  })

  it('keeps a plan an admin set on a Polar subscription through renewals', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: true, status: 'active', polarSubscriptionId: 'sub_A', polarProductId: 'prod_pro_y' })

    await service.switchPlan(event({ newPlanPolarProductId: 'prod_pro_y', recurringInterval: 'year', currentPeriodEnd: t('2032-12-25T00:00:00Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(String(activeRows()[0].plan)).toBe(String(plan('custom0')._id))
    expect(activeRows()[0].currentPeriodEnd).toEqual(t('2032-12-25T00:00:00Z'))
  })

  it('drops the hand-set plan when the user changes product', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: true, status: 'active', polarSubscriptionId: 'sub_A', polarProductId: 'prod_pro_y' })

    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_y' }))

    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
  })

  it('ends a hand-set plan when its Polar subscription ends', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: true, status: 'active', polarSubscriptionId: 'sub_A', polarProductId: 'prod_pro_y' })

    await service.switchPlan(revoked({ newPlanPolarProductId: 'prod_pro_y' }))

    expect(activeRows()).toHaveLength(0)
  })

  it('lets the newest of two live subscriptions win, whichever renews', async () => {
    await service.switchPlan(event({ polarSubscriptionId: 'sub_new', newPlanPolarProductId: 'prod_scale_m', subscriptionStartDate: t('2031-06-13T00:00:00Z') }))
    await service.switchPlan(event({ polarSubscriptionId: 'sub_old', subscriptionStartDate: t('2030-02-15T00:00:00Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].polarSubscriptionId).toBe('sub_new')
    // Polar still bills the older one, so it keeps the Polar status.
    expect(rowsOf('sub_old')[0]).toMatchObject({ isActive: false, status: 'active' })
  })

  it('finds the user from the stored row when the event has none', async () => {
    await service.switchPlan(event())
    await service.switchPlan(revoked({ userId: undefined }))

    expect(activeRows()).toHaveLength(0)
  })

  it('rejects an event it cannot place', async () => {
    await expect(service.switchPlan(event({ userId: undefined }))).rejects.toThrow('No user')
    await expect(service.switchPlan(event({ newPlanPolarProductId: 'prod_unknown' }))).rejects.toThrow('Plan not found')
  })

  it('still ends a subscription whose product is unknown', async () => {
    await service.switchPlan(event())
    await service.switchPlan(revoked({ newPlanPolarProductId: 'prod_retired' }))

    expect(activeRows()).toHaveLength(0)
  })

  it('ignores a late event without a time and keeps the newest one recorded', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    await service.switchPlan(event({ modifiedAt: null }))
    await service.switchPlan(event({ modifiedAt: undefined }))

    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
    expect(subs.rows.every((r) => r.polarEventAt instanceof Date)).toBe(true)
  })

  it('hands over to the other live subscription when the active one ends', async () => {
    await service.switchPlan(event({ polarSubscriptionId: 'sub_old', subscriptionStartDate: t('2030-02-15T00:00:00Z') }))
    await service.switchPlan(event({ polarSubscriptionId: 'sub_new', newPlanPolarProductId: 'prod_scale_m', subscriptionStartDate: t('2031-06-13T00:00:00Z') }))
    expect(activeRows()[0].polarSubscriptionId).toBe('sub_new')

    await service.switchPlan(revoked({ polarSubscriptionId: 'sub_new', newPlanPolarProductId: 'prod_scale_m' }))

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].polarSubscriptionId).toBe('sub_old')
  })

  it('does not hand over to an ended, hand-set or legacy history row', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: false, assignedBy: 'admin@example.com' })
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: false, status: 'active', polarSubscriptionId: 'sub_history' })
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('pro')._id, isActive: false, status: 'canceled', polarSubscriptionId: 'sub_gone' })
    await service.switchPlan(event())
    await service.switchPlan(revoked())

    expect(activeRows()).toHaveLength(0)
  })

  it('does not take a live row without an id for an unrelated old purchase', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('pro')._id, isActive: true, status: 'active', subscriptionStartDate: t('2031-03-01T00:00:00Z') })

    await service.switchPlan(revoked({ polarSubscriptionId: 'sub_old' }))

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].polarSubscriptionId).toBeUndefined()
    expect(rowsOf('sub_old')[0]).toMatchObject({ isActive: false })
  })

  it('records the end cause on the current row, not on plan change history', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    await service.switchPlan(revoked())
    await service.recordChurnCause({ polarSubscriptionId: 'sub_A', churnCause: 'payment_failed' })

    const withCause = rowsOf('sub_A').filter((r) => r.churnCause)
    expect(withCause).toHaveLength(1)
    expect(String(withCause[0].plan)).toBe(String(plan('scale')._id))
  })

  it('surfaces a duplicate key error that is not the race it expects', async () => {
    const other = Object.assign(new Error('E11000'), { code: 11000, keyPattern: { user: 1, isActive: 1 } })
    jest.spyOn(subs, 'save').mockRejectedValueOnce(other)

    await expect(service.switchPlan(event())).rejects.toBe(other)
  })

  it('drops an update that read the rows before a concurrent revoke wrote', async () => {
    await service.switchPlan(event())
    const stale = await subs.findBy({ polarSubscriptionId: 'sub_A' })
    await service.switchPlan(revoked())
    jest.spyOn(subs, 'findBy').mockResolvedValueOnce(stale)

    await service.switchPlan(event({ modifiedAt: t('2031-10-04T09:41:30Z') }))

    expect(activeRows()).toHaveLength(0)
    expect(subs.rows).toHaveLength(1)
  })

  it('drops an older update that raced a newer one', async () => {
    await service.switchPlan(event())
    const stale = await subs.findBy({ polarSubscriptionId: 'sub_A' })
    await service.switchPlan(event({ amount: 2000, modifiedAt: t('2031-09-20T00:00:00Z') }))
    jest.spyOn(subs, 'findBy').mockResolvedValueOnce(stale)

    await service.switchPlan(event({ amount: 1000, modifiedAt: t('2031-09-15T00:00:00Z') }))

    expect(activeRows()[0].amount).toBe(2000)
  })

  it('ends a plan change that raced the revoke of the same subscription', async () => {
    await service.switchPlan(event())
    const stale = await subs.findBy({ polarSubscriptionId: 'sub_A' })
    await service.switchPlan(revoked())
    jest.spyOn(subs, 'findBy').mockResolvedValueOnce(stale)

    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-10-04T09:41:30Z') }))

    expect(activeRows()).toHaveLength(0)
    expect(rowsOf('sub_A').every((r) => r.polarEndedAt)).toBe(true)
  })

  it('applies the same event twice without change', async () => {
    await service.switchPlan(event())
    const first = JSON.stringify(subs.rows)
    await service.switchPlan(event())

    expect(JSON.stringify(subs.rows)).toBe(first)
  })
})
