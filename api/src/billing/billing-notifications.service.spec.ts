import {
  BillingNotificationsService,
  emailAttemptCovers,
} from './billing-notifications.service'
import { BillingNotificationType } from './billing-notification-type'

describe('BillingNotificationsService - notifyOnce', () => {
  const userId = '507f1f77bcf86cd799439011'
  const type = BillingNotificationType.MONTHLY_LIMIT_REACHED
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600 * 1000)
  const today = () => new Date().toISOString().slice(0, 10)

  let model: { findOneBy: jest.Mock; save: jest.Mock }
  let queue: { enqueue: jest.Mock }
  let service: BillingNotificationsService

  const storedDoc = (fields: Record<string, any> = {}) => ({
    _id: 'n1',
    user: userId,
    type,
    title: 'title',
    message: 'message',
    meta: {},
    updatedAt: hoursAgo(2),
    ...fields,
  })

  const notify = (extra: Record<string, any> = {}) =>
    service.notifyOnce({
      userId,
      type,
      title: 'title',
      message: 'message',
      emailKey: 'U2',
      ...extra,
    })

  beforeEach(() => {
    model = {
      findOneBy: jest.fn(),
      save: jest.fn().mockImplementation((doc) =>
        Promise.resolve({ ...storedDoc(), ...doc, _id: 'n1' }),
      ),
    }
    queue = { enqueue: jest.fn().mockResolvedValue(undefined) }
    service = new BillingNotificationsService(model as any, queue as any)
  })

  it('creates the notice and queues the first email', async () => {
    model.findOneBy.mockResolvedValue(null)

    await notify()

    expect(model.save.mock.calls[0][0]).toMatchObject({
      user: userId,
      type,
      title: 'title',
      message: 'message',
      meta: {},
    })
    expect(queue.enqueue).toHaveBeenCalledTimes(1)
    expect(queue.enqueue.mock.calls[0][2]).toMatchObject({
      emailKey: 'U2',
      sendEmail: true,
    })
    expect(queue.enqueue.mock.calls[0][3]).toMatchObject({
      jobId: 'n1:U2:0',
      delayMs: 30000,
      attempts: 3,
      backoffMs: 2000,
    })
  })

  it('refreshes the in-app notice at most once an hour', async () => {
    model.findOneBy.mockResolvedValue(storedDoc({ updatedAt: hoursAgo(0.5) }))

    await notify({ emailKey: null })

    expect(model.save).not.toHaveBeenCalled()
  })

  it('refreshes the in-app notice at once when its text changed', async () => {
    model.findOneBy.mockResolvedValue(
      storedDoc({ updatedAt: hoursAgo(0.1), title: 'Your batch did not fit' }),
    )
    await notify({ emailKey: null })

    expect(model.save.mock.calls[0][0]).toMatchObject({
      title: 'title',
      message: 'message',
    })
  })

  it('keeps an in-app notice without queueing an email when there is no template', async () => {
    model.findOneBy.mockResolvedValue(null)

    await notify({ emailKey: null })

    expect(model.save).toHaveBeenCalled()
    expect(queue.enqueue).not.toHaveBeenCalled()
  })

  it.each([
    ['sent 10 days ago', 'sent', 240],
    ['skipped 10 days ago', 'skipped', 240],
    ['failed 30 minutes ago', 'failed', 0.5],
  ])('does not queue U2 again when it was %s', async (_l, result, hours) => {
    model.findOneBy.mockResolvedValue(
      storedDoc({
        updatedAt: hoursAgo(0.1),
        lastEmailKey: 'U2',
        lastEmailResult: result,
        lastEmailAttemptAt: hoursAgo(hours),
      }),
    )

    await notify()

    expect(queue.enqueue).not.toHaveBeenCalled()
  })

  it('queues a monthly email again once a new billing period starts', async () => {
    model.findOneBy.mockResolvedValue(
      storedDoc({
        updatedAt: hoursAgo(0.1),
        lastEmailKey: 'U2',
        lastEmailResult: 'sent',
        lastEmailAttemptAt: hoursAgo(48),
      }),
    )

    await notify({ meta: { monthlyPeriodStart: hoursAgo(24).toISOString() } })
    expect(queue.enqueue).toHaveBeenCalledTimes(1)

    queue.enqueue.mockClear()
    await notify({ meta: { monthlyPeriodStart: hoursAgo(72) } })
    expect(queue.enqueue).not.toHaveBeenCalled()
  })

  it('retries a failed email after an hour', async () => {
    const attempt = hoursAgo(2)
    model.findOneBy.mockResolvedValue(
      storedDoc({
        updatedAt: hoursAgo(0.1),
        lastEmailKey: 'U2',
        lastEmailResult: 'failed',
        lastEmailAttemptAt: attempt,
      }),
    )

    await notify()

    expect(queue.enqueue.mock.calls[0][3].jobId).toBe(
      `n1:U2:${attempt.getTime()}`,
    )
  })

  it('does not let one plan variant hold back another', async () => {
    model.findOneBy.mockResolvedValue(
      storedDoc({
        updatedAt: hoursAgo(0.1),
        lastEmailKey: 'U2',
        lastEmailResult: 'sent',
        lastEmailAttemptAt: hoursAgo(24),
      }),
    )

    await notify({ emailKey: 'U2_paid' })

    expect(queue.enqueue.mock.calls[0][2].emailKey).toBe('U2_paid')
  })

  it('records the hit day even when the notice is fresh and the email is covered', async () => {
    const covered = storedDoc({
      updatedAt: hoursAgo(0.1),
      lastEmailKey: 'U2',
      lastEmailResult: 'sent',
      lastEmailAttemptAt: hoursAgo(1),
    })
    model.findOneBy.mockResolvedValue(covered)

    await notify({ recordHit: true })

    expect(model.save.mock.calls[0][0]).toMatchObject({
      user: userId,
      type,
      hitDays: [today()],
      lastHitAt: expect.any(Date),
    })
    expect(queue.enqueue).not.toHaveBeenCalled()
  })

  it('creates the row with the hit day when it is missing', async () => {
    model.findOneBy.mockResolvedValue(null)

    await notify({
      type: BillingNotificationType.DAILY_LIMIT_REACHED,
      title: 'Your batch did not fit',
      recordHit: true,
      emailKey: 'U5',
    })

    expect(model.save.mock.calls[0][0]).toMatchObject({
      type: BillingNotificationType.DAILY_LIMIT_REACHED,
      title: 'Your batch did not fit',
      lastHitAt: expect.any(Date),
      hitDays: [today()],
    })
  })

  it('queues the figures of this event, not the stored notice', async () => {
    model.findOneBy.mockResolvedValue(
      storedDoc({ updatedAt: hoursAgo(0.1), meta: { old: true } }),
    )

    await notify({ emailKey: 'U5', meta: { roomWindow: 'daily', roomLeft: 1 } })

    expect(queue.enqueue.mock.calls[0][2].meta).toEqual({
      roomWindow: 'daily',
      roomLeft: 1,
    })
  })

  it('skips the hit write when the day is recorded and the last hit is recent', async () => {
    model.findOneBy.mockResolvedValue(
      storedDoc({
        updatedAt: hoursAgo(0.1),
        hitDays: [today()],
        lastHitAt: new Date(Date.now() - 10_000),
      }),
    )

    await notify({ recordHit: true, emailKey: null })

    expect(model.save).not.toHaveBeenCalled()
  })
})

describe('emailAttemptCovers', () => {
  const now = new Date('2026-09-27T12:00:00Z')
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86400000)

  it('uses each template window', () => {
    const doc = (key: string, days: number) => ({
      lastEmailKey: key,
      lastEmailResult: 'sent' as const,
      lastEmailAttemptAt: daysAgo(days),
    })
    expect(emailAttemptCovers(doc('U4', 6), 'U4', now)).toBe(true)
    expect(emailAttemptCovers(doc('U4', 8), 'U4', now)).toBe(false)
    expect(emailAttemptCovers(doc('U1', 29), 'U1', now)).toBe(true)
    expect(emailAttemptCovers(doc('U1', 31), 'U1', now)).toBe(false)
    expect(emailAttemptCovers(null, 'U1', now)).toBe(false)
  })

  it('covers a monthly email for the rest of its billing period only', () => {
    const doc = (days: number, result: 'sent' | 'failed' = 'sent') => ({
      lastEmailKey: 'U2',
      lastEmailResult: result,
      lastEmailAttemptAt: daysAgo(days),
    })
    const periodStart = daysAgo(10)
    expect(emailAttemptCovers(doc(9), 'U2', now, periodStart)).toBe(true)
    expect(emailAttemptCovers(doc(11), 'U2', now, periodStart)).toBe(false)
    expect(emailAttemptCovers(doc(0.5, 'failed'), 'U2', now, periodStart)).toBe(
      false,
    )
    expect(
      emailAttemptCovers(doc(0.01, 'failed'), 'U2', now, periodStart),
    ).toBe(true)
  })

  it('keeps the fixed window for emails that are not per period', () => {
    const doc = {
      lastEmailKey: 'U4',
      lastEmailResult: 'sent' as const,
      lastEmailAttemptAt: daysAgo(6),
    }
    expect(emailAttemptCovers(doc, 'U4', now, daysAgo(1))).toBe(true)
  })
})
