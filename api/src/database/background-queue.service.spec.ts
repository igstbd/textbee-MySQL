import { BackgroundQueueService } from './background-queue.service'
import { BackgroundJobEntity } from './entities/background-job.entity'

describe('BackgroundQueueService', () => {
  const createRepository = () => ({
    create: jest.fn((value) => value),
    save: jest.fn(),
    findOneBy: jest.fn(),
    findBy: jest.fn(),
  })

  const createDataSource = (jobs = createRepository()) => ({
    jobs,
    isInitialized: true,
    getRepository: jest.fn(() => jobs),
    query: jest.fn(),
  })

  it('returns the existing job when a deterministic job ID is enqueued twice', async () => {
    const repository = createRepository()
    const duplicateError = Object.assign(new Error('duplicate'), {
      code: 'ER_DUP_ENTRY',
    })
    const existing = { id: 'existing', queue: 'sms', jobId: 'batch-1:wave-0' }
    repository.save.mockRejectedValue(duplicateError)
    repository.findOneBy.mockResolvedValue(existing)
    const service = new BackgroundQueueService(
      createDataSource(repository) as never,
    )

    await expect(
      service.enqueue(
        'sms',
        'send-sms',
        { smsBatchId: 'batch-1' },
        { jobId: 'batch-1:wave-0' },
      ),
    ).resolves.toBe(existing)
    expect(repository.findOneBy).toHaveBeenCalledWith({
      queue: 'sms',
      jobId: 'batch-1:wave-0',
    })
  })

  it('claims due jobs under a unique lease and runs the registered handler', async () => {
    const job = {
      id: 'job-1',
      queue: 'sms',
      name: 'send-sms',
      jobId: 'batch-1:wave-0',
      payload: { smsBatchId: 'batch-1' },
      attempts: 1,
      priority: 1,
      availableAt: new Date(),
      maxAttempts: 1,
      state: 'active',
      lockedBy: 'worker',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as BackgroundJobEntity
    const repository = createRepository()
    repository.findBy.mockResolvedValue([job])
    const dataSource = createDataSource(repository)
    dataSource.query.mockResolvedValue({ affectedRows: 1 })
    const service = new BackgroundQueueService(dataSource as never)
    const handler = jest.fn().mockResolvedValue(undefined)
    service.registerHandler('sms', 'send-sms', handler, 10)

    await service.processDueJobs()

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE background_jobs'),
      expect.arrayContaining([expect.any(String), expect.any(Number), 100]),
    )
    expect(handler).toHaveBeenCalledWith(job.payload, {
      id: 'job-1',
      jobId: 'batch-1:wave-0',
      attempts: 1,
    })
    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining("SET state = 'completed'"),
      ['job-1', expect.any(String)],
    )
  })

  it('releases failed jobs for retry and records the error', async () => {
    const job = {
      id: 'job-2',
      queue: 'sms',
      name: 'send-sms',
      jobId: 'batch-1:wave-1',
      payload: {},
      attempts: 1,
      priority: 1,
      availableAt: new Date(),
      maxAttempts: 3,
      backoffMs: 2000,
      state: 'active',
      lockedBy: 'worker',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as BackgroundJobEntity
    const repository = createRepository()
    repository.findBy.mockResolvedValue([job])
    const dataSource = createDataSource(repository)
    dataSource.query.mockResolvedValue({ affectedRows: 1 })
    const service = new BackgroundQueueService(dataSource as never)
    service.registerHandler(
      'sms',
      'send-sms',
      jest.fn().mockRejectedValue(new Error('push failed')),
    )

    await service.processDueJobs()

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('last_error = ?'),
      [
        'waiting',
        'waiting',
        2_000_000,
        'waiting',
        'push failed',
        'job-2',
        expect.any(String),
      ],
    )
  })
})
