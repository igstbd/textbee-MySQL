import { Injectable, Logger } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import { randomUUID } from 'node:crypto'
import { DataSource, Repository } from 'typeorm'
import { BackgroundJobEntity } from './entities/background-job.entity'

export interface BackgroundJobOptions {
  jobId?: string
  delayMs?: number
  attempts?: number
  backoffMs?: number
  priority?: number
}

export interface BackgroundJobHandlerContext {
  id: string
  jobId: string
  attempts: number
}

type RegisteredHandler = {
  run: (
    payload: Record<string, unknown>,
    context: BackgroundJobHandlerContext,
  ) => Promise<void>
  concurrency: number
}

const CLAIM_LIMIT = 100
const LOCK_LEASE_MS = 10 * 60 * 1000
const LOCK_RENEW_INTERVAL_MS = 60 * 1000
const MAX_BACKOFF_MS = 24 * 60 * 60 * 1000

const handlerKey = (queue: string, name: string) => `${queue}\0${name}`

const affectedRows = (result: unknown): number => {
  if (!result || typeof result !== 'object') return 0
  const record = result as Record<string, unknown>
  const value = record.affectedRows ?? record.affected
  return typeof value === 'number' ? value : 0
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

@Injectable()
export class BackgroundQueueService {
  private readonly logger = new Logger(BackgroundQueueService.name)
  private readonly jobs: Repository<BackgroundJobEntity>
  private readonly handlers = new Map<string, RegisteredHandler>()
  private polling = false

  constructor(private readonly dataSource: DataSource) {
    this.jobs = this.dataSource.getRepository(BackgroundJobEntity)
  }

  async enqueue(
    queue: string,
    name: string,
    payload: Record<string, unknown>,
    options: BackgroundJobOptions = {},
  ): Promise<BackgroundJobEntity> {
    const jobId = options.jobId ?? randomUUID()
    const job = this.jobs.create({
      id: randomUUID(),
      queue,
      name,
      jobId,
      payload,
      state: 'waiting',
      priority: options.priority ?? 0,
      availableAt: new Date(Date.now() + Math.max(0, options.delayMs ?? 0)),
      attempts: 0,
      maxAttempts: Math.max(1, options.attempts ?? 1),
      backoffMs: options.backoffMs,
    })

    try {
      return await this.jobs.save(job)
    } catch (error) {
      if (!this.isDuplicateKeyError(error)) throw error

      const existing = await this.jobs.findOneBy({ queue, jobId })
      if (!existing) throw error
      return existing
    }
  }

  async cancelWaitingJobs(
    jobs: Pick<BackgroundJobEntity, 'id'>[],
  ): Promise<string[]> {
    if (jobs.length === 0) return []

    const results = await Promise.all(
      jobs.map(async ({ id }) => {
        const result = await this.dataSource.query(
          "DELETE FROM background_jobs WHERE state = 'waiting' AND id = ?",
          [id],
        )
        return affectedRows(result) === 1 ? id : undefined
      }),
    )
    return results.filter((id): id is string => id !== undefined)
  }

  async queueSnapshots(queues: string[]): Promise<
    Array<{
      name: string
      activeStartedAt: number[]
      oldestWaitingReadyAt: number | null
    }>
  > {
    if (queues.length === 0) return []
    const rows = (await this.dataSource.query(
      `SELECT queue AS name, state,
              UNIX_TIMESTAMP(updated_at) * 1000 AS active_started_at,
              UNIX_TIMESTAMP(available_at) * 1000 AS ready_at
       FROM background_jobs
       WHERE queue IN (${queues.map(() => '?').join(', ')})
         AND state IN ('active', 'waiting')`,
      queues,
    )) as Array<{
      name: string
      state: 'active' | 'waiting'
      active_started_at: number | string | null
      ready_at: number | string | null
    }>

    return queues.map((name) => {
      const selected = rows.filter((row) => row.name === name)
      const activeStartedAt = selected
        .filter(
          (row) => row.state === 'active' && row.active_started_at !== null,
        )
        .map((row) => Number(row.active_started_at))
      const readyTimes = selected
        .filter((row) => row.state === 'waiting' && row.ready_at !== null)
        .map((row) => Number(row.ready_at))
      return {
        name,
        activeStartedAt,
        oldestWaitingReadyAt: readyTimes.length
          ? Math.min(...readyTimes)
          : null,
      }
    })
  }

  registerHandler(
    queue: string,
    name: string,
    run: RegisteredHandler['run'],
    concurrency = 1,
  ): void {
    const key = handlerKey(queue, name)
    if (this.handlers.has(key)) {
      throw new Error(
        `A background job handler is already registered for ${queue}/${name}`,
      )
    }
    this.handlers.set(key, {
      run,
      concurrency: Math.max(1, Math.floor(concurrency)),
    })
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async processDueJobs(): Promise<void> {
    if (!this.dataSource.isInitialized) return
    if (this.polling) return
    this.polling = true

    try {
      await this.recoverExpiredLeases()
      const workerId = randomUUID()
      await this.dataSource.query(
        `UPDATE background_jobs
         SET state = 'active',
             locked_by = ?,
             locked_until = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? MICROSECOND),
             attempts = attempts + 1
         WHERE state = 'waiting' AND available_at <= UTC_TIMESTAMP(3)
         ORDER BY priority ASC, available_at ASC, created_at ASC
         LIMIT ?`,
        [workerId, LOCK_LEASE_MS * 1000, CLAIM_LIMIT],
      )

      const claimed = await this.jobs.findBy({
        state: 'active',
        lockedBy: workerId,
      })
      await this.runClaimedJobs(claimed, workerId)
    } catch (error) {
      this.logger.error('MySQL background queue poll failed', error)
    } finally {
      this.polling = false
    }
  }

  private async runClaimedJobs(
    claimed: BackgroundJobEntity[],
    workerId: string,
  ): Promise<void> {
    const grouped = new Map<RegisteredHandler, BackgroundJobEntity[]>()
    const heartbeats = claimed.map((job) => {
      const heartbeat = setInterval(() => {
        void this.renewLease(job.id, workerId).catch((error) => {
          this.logger.error(`Could not renew MySQL job lease ${job.id}`, error)
        })
      }, LOCK_RENEW_INTERVAL_MS)
      heartbeat.unref?.()
      return heartbeat
    })

    try {
      for (const job of claimed) {
        const handler = this.handlers.get(handlerKey(job.queue, job.name))
        if (!handler) {
          this.logger.error(
            `No handler registered for background job ${job.queue}/${job.name}`,
          )
          await this.failJob(
            job,
            workerId,
            `No handler registered for ${job.queue}/${job.name}`,
          )
          continue
        }
        const group = grouped.get(handler) ?? []
        group.push(job)
        grouped.set(handler, group)
      }

      await Promise.all(
        [...grouped].map(([handler, jobs]) =>
          this.runWithConcurrency(jobs, handler.concurrency, (job) =>
            this.runJob(job, workerId, handler),
          ),
        ),
      )
    } finally {
      heartbeats.forEach(clearInterval)
    }
  }

  private async runWithConcurrency(
    jobs: BackgroundJobEntity[],
    concurrency: number,
    run: (job: BackgroundJobEntity) => Promise<void>,
  ): Promise<void> {
    let next = 0
    await Promise.all(
      Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
        while (next < jobs.length) {
          const job = jobs[next++]
          await run(job)
        }
      }),
    )
  }

  private async runJob(
    job: BackgroundJobEntity,
    workerId: string,
    handler: RegisteredHandler,
  ): Promise<void> {
    try {
      await handler.run(job.payload, {
        id: job.id,
        jobId: job.jobId,
        attempts: job.attempts,
      })
      const result = await this.dataSource.query(
        `UPDATE background_jobs
         SET state = 'completed', locked_by = NULL, locked_until = NULL,
             finished_at = UTC_TIMESTAMP(3)
         WHERE id = ? AND state = 'active' AND locked_by = ?`,
        [job.id, workerId],
      )
      if (affectedRows(result) !== 1) {
        this.logger.warn(
          `MySQL job ${job.id} completed after its lease was lost`,
        )
      }
    } catch (error) {
      this.logger.error(`MySQL background job ${job.id} failed`, error)
      await this.failJob(job, workerId, errorMessage(error))
    }
  }

  private async renewLease(id: string, workerId: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE background_jobs
       SET locked_until = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? MICROSECOND)
       WHERE id = ? AND state = 'active' AND locked_by = ?`,
      [LOCK_LEASE_MS * 1000, id, workerId],
    )
  }

  private async recoverExpiredLeases(): Promise<void> {
    await this.dataSource.query(
      `UPDATE background_jobs
       SET state = IF(attempts >= max_attempts, 'failed', 'waiting'),
           available_at = IF(attempts >= max_attempts, available_at, UTC_TIMESTAMP(3)),
           finished_at = IF(attempts >= max_attempts, UTC_TIMESTAMP(3), NULL),
           last_error = COALESCE(last_error, 'Worker lease expired'),
           locked_by = NULL,
           locked_until = NULL
       WHERE state = 'active' AND locked_until <= UTC_TIMESTAMP(3)`,
    )
  }

  private async failJob(
    job: BackgroundJobEntity,
    workerId: string,
    message: string,
  ): Promise<void> {
    const exhausted = job.attempts >= job.maxAttempts
    const backoffMs = Math.min(
      MAX_BACKOFF_MS,
      (job.backoffMs ?? 0) * 2 ** Math.max(0, job.attempts - 1),
    )

    await this.dataSource.query(
      `UPDATE background_jobs
       SET state = ?, available_at = IF(? = 'waiting',
             DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? MICROSECOND), available_at),
           finished_at = IF(? = 'failed', UTC_TIMESTAMP(3), NULL),
           last_error = ?, locked_by = NULL, locked_until = NULL
       WHERE id = ? AND state = 'active' AND locked_by = ?`,
      [
        exhausted ? 'failed' : 'waiting',
        exhausted ? 'failed' : 'waiting',
        backoffMs * 1000,
        exhausted ? 'failed' : 'waiting',
        message.slice(0, 60_000),
        job.id,
        workerId,
      ],
    )
  }

  private isDuplicateKeyError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false
    const record = error as {
      code?: unknown
      driverError?: { code?: unknown }
    }
    return (
      record.code === 'ER_DUP_ENTRY' ||
      record.driverError?.code === 'ER_DUP_ENTRY'
    )
  }
}
