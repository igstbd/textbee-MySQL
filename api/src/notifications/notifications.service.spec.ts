import { BadRequestException } from '@nestjs/common'
import { NotificationsService } from './notifications.service'

const USER_ID = '507f1f77bcf86cd799439011'
const OTHER_USER_ID = '507f1f77bcf86cd799439022'
const NOTIFICATION_ID = '507f1f77bcf86cd7994390aa'

const user = (id = USER_ID) => ({ _id: id }) as any

const activeRecord = (over: Record<string, any> = {}) => ({
  id: NOTIFICATION_ID,
  key: 'upgrade-to-pro',
  kind: 'campaign',
  placement: 'tile',
  tone: 'promo',
  renderer: 'standard',
  priority: 1,
  weight: 1,
  group: null,
  audience: null,
  schedule: null,
  dismiss: { enabled: true, mode: 'permanent' },
  frequency: null,
  variants: [{ id: 'v1', title: 'Go Pro', weight: 1 }],
  stats: {},
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  ...over,
})

const build = (settingsOver: Record<string, any> = {}, records: any[] = []) => {
  const settings = {
    scope: 'default',
    engineEnabled: false,
    engineEnabledForUserIds: [],
    globalEnabled: true,
    maxTilesAtOnce: 2,
    maxModalsPerLoad: 1,
    modalMinIntervalHours: 24,
    systemBypassesCap: true,
    latestAppVersionCode: 20,
    ...settingsOver,
  }
  const notificationRepository: any = {
    findBy: jest.fn().mockResolvedValue(records),
    find: jest.fn().mockResolvedValue(records),
    findOneBy: jest
      .fn()
      .mockImplementation(({ id }) =>
        Promise.resolve(records.find((record) => record.id === id) ?? null),
      ),
  }
  const stateRepository: any = { findBy: jest.fn().mockResolvedValue([]) }
  const settingsRepository: any = {
    findOneBy: jest.fn().mockResolvedValue(settings),
  }
  const dataSource: any = { query: jest.fn().mockResolvedValue([]) }
  const contextLoader: any = { build: jest.fn().mockResolvedValue({}) }
  const service = new NotificationsService(
    notificationRepository,
    stateRepository,
    settingsRepository,
    dataSource,
    contextLoader,
  )
  return {
    service,
    notificationRepository,
    stateRepository,
    settingsRepository,
    dataSource,
    contextLoader,
    settings,
  }
}

describe('NotificationsService feed and the engine flag', () => {
  it('does no feed work when the engine is off', async () => {
    const t = build({}, [activeRecord()])

    await expect(t.service.getFeed(user())).resolves.toEqual({
      engineEnabled: false,
      settings: null,
      notifications: [],
    })
    expect(t.notificationRepository.findBy).not.toHaveBeenCalled()
    expect(t.stateRepository.findBy).not.toHaveBeenCalled()
    expect(t.contextLoader.build).not.toHaveBeenCalled()
  })

  it('applies the allowlist while the engine flag is off', async () => {
    const t = build({ engineEnabledForUserIds: [USER_ID] }, [activeRecord()])
    expect((await t.service.getFeed(user())).engineEnabled).toBe(true)
    expect((await t.service.getFeed(user(OTHER_USER_ID))).engineEnabled).toBe(
      false,
    )
  })

  it('stays on the engine but returns an empty feed when globally disabled', async () => {
    const t = build({ engineEnabled: true, globalEnabled: false }, [
      activeRecord(),
    ])
    const feed = await t.service.getFeed(user())
    expect(feed).toMatchObject({ engineEnabled: true, notifications: [] })
    expect(t.notificationRepository.findBy).not.toHaveBeenCalled()
  })

  it('returns a ranked notification with the existing response shape', async () => {
    const t = build({ engineEnabled: true }, [activeRecord()])
    const feed = await t.service.getFeed(user())
    expect(feed.notifications[0]).toMatchObject({
      key: 'upgrade-to-pro',
      rank: 1,
      variantId: 'v1',
      title: 'Go Pro',
      dismissible: true,
    })
    expect(feed.settings).toEqual({ maxTilesAtOnce: 2, maxModalsPerLoad: 1 })
  })

  it('caches active candidates but reloads after clearing the cache', async () => {
    const t = build({ engineEnabled: true }, [activeRecord()])
    await t.service.getFeed(user())
    await t.service.getFeed(user())
    expect(t.notificationRepository.findBy).toHaveBeenCalledTimes(1)
    t.service.clearCandidateCache()
    await t.service.getFeed(user())
    expect(t.notificationRepository.findBy).toHaveBeenCalledTimes(2)
  })

  it('creates default settings with the engine disabled', async () => {
    const t = build()
    t.settingsRepository.findOneBy
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(t.settings)
    await t.service.getSettings()
    expect(t.dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining(
        'INSERT IGNORE INTO dashboard_notification_settings',
      ),
    )
  })
})

describe('NotificationsService.recordEvents', () => {
  const withKnown = (dismiss: any = { enabled: true, mode: 'permanent' }) => {
    const record = activeRecord({ dismiss })
    return build({ engineEnabled: true }, [record])
  }

  it('accepts empty input and refuses oversized batches', async () => {
    const t = withKnown()
    await expect(t.service.recordEvents(user(), [])).resolves.toEqual({
      recorded: 0,
    })
    const tooMany = Array.from({ length: 21 }, () => ({
      notificationId: NOTIFICATION_ID,
      type: 'impression' as const,
    }))
    await expect(t.service.recordEvents(user(), tooMany)).rejects.toThrow(
      BadRequestException,
    )
  })

  it('writes impression and click state and atomically increments JSON stats', async () => {
    const t = withKnown()
    const result = await t.service.recordEvents(user(), [
      { notificationId: NOTIFICATION_ID, type: 'impression', variantId: 'v1' },
      { notificationId: NOTIFICATION_ID, type: 'click' },
    ])
    expect(result).toEqual({ recorded: 2 })
    const stateWrite = t.dataSource.query.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO dashboard_notification_states'),
    )
    expect(stateWrite[1]).toMatchObject([
      expect.stringMatching(/^[0-9a-f]{24}$/),
      USER_ID,
      NOTIFICATION_ID,
      1,
      expect.any(Date),
      expect.any(Date),
      expect.any(Date),
      null,
      null,
      'v1',
    ])
    const statsWrite = t.dataSource.query.mock.calls.find(([sql]) =>
      sql.includes('JSON_SET'),
    )
    expect(statsWrite[0]).toContain('$.impressions')
    expect(statsWrite[0]).toContain('$.clicks')
    expect(statsWrite[1]).toEqual([1, 1, 1, NOTIFICATION_ID])
  })

  it('ignores malformed ids and non-dismissible events without writing', async () => {
    const t = withKnown({ enabled: false })
    const result = await t.service.recordEvents(user(), [
      { notificationId: 'bad', type: 'impression' },
      { notificationId: NOTIFICATION_ID, type: 'dismiss' },
    ])
    expect(result).toEqual({ recorded: 0 })
    expect(t.dataSource.query).not.toHaveBeenCalled()
  })

  it('records snooze dismissals with a finite snooze window', async () => {
    const t = withKnown({ enabled: true, mode: 'snooze', snoozeHours: 24 })
    await t.service.recordEvents(user(), [
      { notificationId: NOTIFICATION_ID, type: 'dismiss' },
    ])
    const stateWrite = t.dataSource.query.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO dashboard_notification_states'),
    )
    expect(stateWrite[1][7]).toBeInstanceOf(Date)
    expect(stateWrite[1][8]).toBeInstanceOf(Date)
  })
})

describe('NotificationsService.dismiss', () => {
  it('rejects unknown and non-dismissible notifications', async () => {
    const t = build()
    await expect(t.service.dismiss(user(), 'invalid')).rejects.toThrow(
      BadRequestException,
    )
    const blocked = build({}, [activeRecord({ dismiss: { enabled: false } })])
    await expect(
      blocked.service.dismiss(user(), NOTIFICATION_ID),
    ).rejects.toThrow('cannot be dismissed')
  })

  it('upserts a dismissal and increments the total counter', async () => {
    const t = build({}, [
      activeRecord({
        dismiss: { enabled: true, mode: 'snooze', snoozeHours: 6 },
      }),
    ])
    await t.service.dismiss(user(), NOTIFICATION_ID, 10_000_000)
    const stateWrite = t.dataSource.query.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO dashboard_notification_states'),
    )
    expect(stateWrite[1][7]).toBeInstanceOf(Date)
    const years =
      (stateWrite[1][8].getTime() - Date.now()) / (365 * 24 * 60 * 60 * 1000)
    expect(years).toBeLessThanOrEqual(1.01)
    expect(
      t.dataSource.query.mock.calls.some(([sql]) => sql.includes('JSON_SET')),
    ).toBe(true)
  })
})
