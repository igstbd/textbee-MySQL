import { UserRollupService } from './user-rollup.service'

const USER_ID = '507f1f77bcf86cd799439011'

const builder = (raw: any[] = [], many: any[] = [], count = 0) => {
  const query: any = {
    addSelect: jest.fn(() => query),
    andWhere: jest.fn(() => query),
    getCount: jest.fn().mockResolvedValue(count),
    getMany: jest.fn().mockResolvedValue(many),
    getRawMany: jest.fn().mockResolvedValue(raw),
    groupBy: jest.fn(() => query),
    orderBy: jest.fn(() => query),
    select: jest.fn(() => query),
    take: jest.fn(() => query),
    where: jest.fn(() => query),
  }
  return query
}

const build = () => {
  const userRepository = {
    createQueryBuilder: jest.fn(),
    query: jest.fn().mockResolvedValue([]),
  }
  const apiKeyRepository = { createQueryBuilder: jest.fn() }
  const deviceRepository = { createQueryBuilder: jest.fn() }
  const smsRepository = { createQueryBuilder: jest.fn() }
  const dataSource = { query: jest.fn().mockResolvedValue([]) }
  const service = new UserRollupService(
    userRepository as any,
    apiKeyRepository as any,
    deviceRepository as any,
    smsRepository as any,
    dataSource as any,
  )
  return {
    service,
    userRepository,
    apiKeyRepository,
    deviceRepository,
    smsRepository,
    dataSource,
  }
}

describe('UserRollupService with MySQL', () => {
  it('derives device totals and only counts unrevoked API keys', async () => {
    const ctx = build()
    ctx.deviceRepository.createQueryBuilder.mockReturnValue(
      builder([
        {
          user: USER_ID,
          deviceCount: '2',
          totalSentSms: '42',
          minAppVersionCode: '17',
        },
      ]),
    )
    ctx.apiKeyRepository.createQueryBuilder.mockReturnValue(builder([], [], 3))

    await ctx.service.recomputeForUser(USER_ID)

    expect(ctx.apiKeyRepository.createQueryBuilder).toHaveBeenCalledWith('key')
    const [sql, params] = ctx.userRepository.query.mock.calls[0]
    expect(sql).toContain('UPDATE users SET rollup')
    expect(params[1]).toBe(USER_ID)
    expect(JSON.parse(params[0])).toMatchObject({
      deviceCount: 2,
      apiKeyCount: 3,
      totalSentSms: 42,
      minAppVersionCode: 17,
    })
  })

  it('omits the app version when no device reports one', async () => {
    const ctx = build()
    ctx.deviceRepository.createQueryBuilder.mockReturnValue(
      builder([{ user: USER_ID, deviceCount: 0, totalSentSms: 0 }]),
    )
    ctx.apiKeyRepository.createQueryBuilder.mockReturnValue(builder([], [], 0))

    await ctx.service.recomputeForUser(USER_ID)

    const rollup = JSON.parse(ctx.userRepository.query.mock.calls[0][1][0])
    expect(rollup).not.toHaveProperty('minAppVersionCode')
    expect(rollup.computedAt).toBeTruthy()
  })

  it('walks MySQL user pages and writes the derived rollup in batches', async () => {
    const ctx = build()
    ctx.userRepository.createQueryBuilder
      .mockReturnValueOnce(builder([{ id: USER_ID }]))
      .mockReturnValueOnce(builder([]))
    ctx.deviceRepository.createQueryBuilder.mockReturnValue(builder([]))
    ctx.apiKeyRepository.createQueryBuilder.mockReturnValue(builder([]))

    await expect(ctx.service.recomputeAll({ batchSize: 1 })).resolves.toBe(1)
    expect(ctx.userRepository.query).toHaveBeenCalledTimes(1)
  })

  it('backfills milestones only when the derived date is earlier or absent', async () => {
    const ctx = build()
    const existing = new Date('2026-03-01T00:00:00.000Z')
    const earlier = new Date('2026-02-01T00:00:00.000Z')
    ctx.userRepository.createQueryBuilder
      .mockReturnValueOnce(
        builder([], [{ _id: USER_ID, milestones: { firstSmsAt: existing } }]),
      )
      .mockReturnValueOnce(builder([], []))
    ctx.deviceRepository.createQueryBuilder.mockReturnValue(builder([]))
    ctx.apiKeyRepository.createQueryBuilder.mockReturnValue(builder([]))
    ctx.smsRepository.createQueryBuilder.mockReturnValue(
      builder([{ user: USER_ID, at: earlier }]),
    )

    await expect(
      ctx.service.backfillMilestones({ batchSize: 1 }),
    ).resolves.toBe(1)
    expect(ctx.userRepository.query).toHaveBeenCalledWith(
      'UPDATE users SET milestones = CAST(? AS JSON) WHERE id = ?',
      [JSON.stringify({ firstSmsAt: earlier }), USER_ID],
    )
  })

  it('does not replace a real earlier milestone with a later derived date', async () => {
    const ctx = build()
    const existing = new Date('2026-02-01T00:00:00.000Z')
    ctx.userRepository.createQueryBuilder
      .mockReturnValueOnce(
        builder([], [{ _id: USER_ID, milestones: { firstSmsAt: existing } }]),
      )
      .mockReturnValueOnce(builder([], []))
    ctx.deviceRepository.createQueryBuilder.mockReturnValue(builder([]))
    ctx.apiKeyRepository.createQueryBuilder.mockReturnValue(builder([]))
    ctx.smsRepository.createQueryBuilder.mockReturnValue(
      builder([{ user: USER_ID, at: new Date('2026-03-01T00:00:00.000Z') }]),
    )

    await expect(ctx.service.backfillMilestones()).resolves.toBe(0)
    expect(ctx.userRepository.query).not.toHaveBeenCalled()
  })

  it('counts users whose rollup has not been computed', async () => {
    const ctx = build()
    const query = builder([], [], 17)
    ctx.userRepository.createQueryBuilder.mockReturnValue(query)

    await expect(ctx.service.countMissing()).resolves.toBe(17)
    expect(query.where).toHaveBeenCalledWith(
      "JSON_CONTAINS_PATH(user.rollup, 'one', '$.computedAt') = 0",
    )
  })
})
