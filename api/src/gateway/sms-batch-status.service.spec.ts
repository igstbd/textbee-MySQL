import {
  LARGE_BATCH_REFRESH_MS,
  LARGE_BATCH_THRESHOLD,
  SmsBatchStatusService,
} from './sms-batch-status.service'

describe('SmsBatchStatusService', () => {
  const batchId = '0123456789abcdef01234567'
  let statusRows: Array<{ batch: string; status: string; count: string }>
  let batches: Array<Record<string, any>>
  let updates: Array<Record<string, any>>
  let rejectAggregate: boolean

  const smsQuery = {
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    addGroupBy: jest.fn().mockReturnThis(),
    getRawMany: jest.fn(async () => {
      if (rejectAggregate) throw new Error('db down')
      return statusRows
    }),
  }
  const batchQuery = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn((values) => {
      updates.push(values)
      return batchQuery
    }),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({ affected: 1 }),
    select: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn(async () => batches),
  }
  const smsRepository = { createQueryBuilder: jest.fn(() => smsQuery) }
  const batchRepository = {
    find: jest.fn(async () => batches),
    createQueryBuilder: jest.fn(() => batchQuery),
  }
  let service: SmsBatchStatusService

  beforeEach(() => {
    jest.clearAllMocks()
    updates = []
    rejectAggregate = false
    statusRows = [{ batch: batchId, status: 'sent', count: '1' }]
    batches = [{ _id: batchId, recipientCount: 1, status: 'processing' }]
    service = new SmsBatchStatusService(
      smsRepository as any,
      batchRepository as any,
    )
  })

  afterEach(() => {
    service.onModuleDestroy()
    jest.useRealTimers()
  })

  it('recomputes batch counters and completion time from grouped SMS rows', async () => {
    statusRows = [
      { batch: batchId, status: 'sent', count: '1' },
      { batch: batchId, status: 'delivered', count: '2' },
      { batch: batchId, status: 'failed', count: '1' },
    ]

    await service.refresh([batchId])

    expect(smsQuery.groupBy).toHaveBeenCalledWith('sms.smsBatch')
    expect(updates[0]).toEqual({
      status: 'partial_success',
      successCount: 3,
      sentCount: 1,
      deliveredCount: 2,
      failureCount: 1,
      unknownCount: 0,
      pendingCount: 0,
      dispatchedCount: 0,
      statusCheckedAt: expect.any(Date),
      completedAt: expect.any(Date),
    })
    expect(batchQuery.andWhere).toHaveBeenCalledWith(
      '(status_checked_at IS NULL OR status_checked_at <= :checkedAt)',
      { checkedAt: updates[0].statusCheckedAt },
    )
  })

  it('keeps the existing completion time when the final status is unchanged', async () => {
    const finishedAt = new Date('2026-10-01T00:00:00Z')
    batches = [
      {
        _id: batchId,
        recipientCount: 2,
        status: 'completed',
        completedAt: finishedAt,
      },
    ]
    statusRows = [{ batch: batchId, status: 'delivered', count: '2' }]

    await service.refresh([batchId])

    expect(updates[0].completedAt).toBe(finishedAt)
  })

  it('clears completion time while messages are in flight', async () => {
    statusRows = [
      { batch: batchId, status: 'dispatched', count: '1' },
      { batch: batchId, status: 'unknown', count: '1' },
    ]

    await service.refresh([batchId])

    expect(updates[0]).toMatchObject({
      status: 'processing',
      completedAt: null,
    })
  })

  it('stops batches with no messages from waiting indefinitely', async () => {
    statusRows = []

    await service.refresh([batchId])

    expect(updates[0]).toEqual({
      status: 'unknown',
      statusCheckedAt: expect.any(Date),
    })
  })

  it('ignores malformed IDs and coalesces large-batch refreshes', async () => {
    jest.useFakeTimers()
    batches[0].recipientCount = LARGE_BATCH_THRESHOLD + 1

    await service.refresh(['bad-id', batchId])
    await service.refresh([batchId])
    expect(batchRepository.find).toHaveBeenCalledTimes(1)
    expect(smsRepository.createQueryBuilder).not.toHaveBeenCalled()

    await jest.advanceTimersByTimeAsync(LARGE_BATCH_REFRESH_MS)
    expect(smsRepository.createQueryBuilder).toHaveBeenCalledTimes(1)
    expect(updates).toHaveLength(1)
  })

  it('retries a failed aggregate on the next retry pass', async () => {
    rejectAggregate = true
    await expect(service.refresh([batchId])).resolves.toBeUndefined()
    expect(updates).toHaveLength(0)

    rejectAggregate = false
    await expect(service.retryFailed()).resolves.toBe(1)
    expect(updates).toHaveLength(1)
    await expect(service.retryFailed()).resolves.toBe(0)
  })

  it('recomputes stale processing batches using a bounded MySQL query', async () => {
    const now = new Date('2026-10-04T12:00:00Z')

    await expect(service.recomputeStaleProcessing(now)).resolves.toBe(1)

    expect(batchQuery.where).toHaveBeenCalledWith('batch.status = :status', {
      status: 'processing',
    })
    expect(batchQuery.take).toHaveBeenCalledWith(200)
    expect(updates).toHaveLength(1)
  })
})
