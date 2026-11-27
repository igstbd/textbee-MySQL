import { SmsStatusUpdateTask } from './sms-status-update.task'
import { SmsBatchStatusService } from '../sms-batch-status.service'
import { WebhookService } from '../../webhook/webhook.service'

function queryBuilder(rows: any[] = [], affected = 0) {
  const builder: any = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(rows),
    execute: jest.fn().mockResolvedValue({ affected }),
  }
  return builder
}

describe('SmsStatusUpdateTask MySQL persistence', () => {
  const batchStatus = {
    refresh: jest.fn(),
    recomputeStaleProcessing: jest.fn(),
    retryFailed: jest.fn(),
  }
  const webhookService = { deliverNotification: jest.fn() }
  let smsBuilders: any[]
  let smsQueries: any[]
  let batchBuilder: any
  let task: SmsStatusUpdateTask

  beforeEach(() => {
    jest.clearAllMocks()
    delete process.env.SMS_FINAL_FAILURE_ENABLED
    smsQueries = [queryBuilder(), queryBuilder()]
    smsBuilders = [...smsQueries]
    batchBuilder = queryBuilder()
    const smsRepository = {
      createQueryBuilder: jest.fn(() => smsBuilders.shift()),
    }
    const batchRepository = {
      createQueryBuilder: jest.fn(() => batchBuilder),
    }
    const userRepository = { find: jest.fn().mockResolvedValue([]) }
    task = new SmsStatusUpdateTask(
      smsRepository as any,
      batchRepository as any,
      userRepository as any,
      batchStatus as unknown as SmsBatchStatusService,
      webhookService as unknown as WebhookService,
    )
  })

  it('uses MySQL predicates for pending and dispatched timeouts', async () => {
    await task.handlePendingSmsTimeout()

    expect(smsQueries[0].where).toHaveBeenCalledWith(
      'sms.status = :status',
      { status: 'pending' },
    )
    expect(smsQueries[0].andWhere).toHaveBeenCalledWith(
      '(sms.dispatchDueAt IS NULL OR sms.dispatchDueAt < :cutoff)',
      expect.objectContaining({ cutoff: expect.any(Date) }),
    )
    expect(smsQueries[1].where).toHaveBeenCalledWith(
      'sms.status = :status',
      { status: 'dispatched' },
    )
    expect(batchBuilder.where).toHaveBeenCalledWith(
      'status = :status',
      { status: 'pending' },
    )
    expect(batchBuilder.andWhere).toHaveBeenCalledWith(
      'created_at < :pendingCutoff',
      expect.objectContaining({ pendingCutoff: expect.any(Date) }),
    )
  })

  it('queries JSON claim metadata before failing unclaimed messages', async () => {
    const builder = queryBuilder()
    const repository = { createQueryBuilder: jest.fn(() => builder) }
    task = new SmsStatusUpdateTask(
      repository as any,
      { createQueryBuilder: jest.fn(() => queryBuilder()) } as any,
      { find: jest.fn().mockResolvedValue([]) } as any,
      batchStatus as unknown as SmsBatchStatusService,
      webhookService as unknown as WebhookService,
    )

    await (task as any).failUnclaimedMessages(new Date('2026-01-01T00:00:00Z'))

    expect(builder.andWhere).toHaveBeenCalledWith(
      expect.stringContaining("JSON_UNQUOTE(JSON_EXTRACT(sms.metadata, '$.claimableAt'))"),
      expect.objectContaining({ cutoffText: expect.any(String) }),
    )
    expect(builder.andWhere).toHaveBeenCalledWith(
      "COALESCE(JSON_CONTAINS_PATH(sms.metadata, 'one', '$.handedTo'), 0) = 0",
    )
    expect(builder.andWhere).toHaveBeenCalledWith(
      "COALESCE(JSON_CONTAINS_PATH(sms.metadata, 'one', '$.fcmMessageId'), 0) = 0",
    )
  })
})
