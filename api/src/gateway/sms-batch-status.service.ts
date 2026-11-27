import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, Repository } from 'typeorm'
import { SmsEntity, SmsBatchEntity } from '../database/entities/gateway.entity'
import { countMessageStatuses, summarizeBatch } from './batch-summary'

export const LARGE_BATCH_THRESHOLD = 50
export const LARGE_BATCH_REFRESH_MS = 10_000

const STALE_PROCESSING_MS = 10 * 60 * 1000
const STALE_PROCESSING_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000
const STALE_PROCESSING_LIMIT = 200

type BatchState = Pick<
  SmsBatchEntity,
  '_id' | 'recipientCount' | 'status' | 'completedAt'
>

function toId(value: unknown): string | null {
  const raw = (value as { _id?: unknown })?._id ?? value
  const text = raw == null ? '' : String(raw)
  return /^[a-f\d]{24}$/i.test(text) ? text : null
}

@Injectable()
export class SmsBatchStatusService implements OnModuleDestroy {
  private readonly logger = new Logger(SmsBatchStatusService.name)
  private readonly timers = new Map<string, NodeJS.Timeout>()
  private readonly failed = new Map<string, string>()

  constructor(
    @InjectRepository(SmsEntity)
    private readonly smsRepository: Repository<SmsEntity>,
    @InjectRepository(SmsBatchEntity)
    private readonly batchRepository: Repository<SmsBatchEntity>,
  ) {}

  onModuleDestroy() {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }

  async refresh(batchIds: unknown[]): Promise<void> {
    const ids = this.uniqueIds(batchIds).filter((id) => !this.timers.has(id))
    if (ids.length === 0) return
    try {
      const batches = await this.loadBatches(ids)
      const now: BatchState[] = []
      for (const batch of batches) {
        if ((batch.recipientCount ?? 0) > LARGE_BATCH_THRESHOLD) {
          this.schedule(batch._id)
        } else {
          now.push(batch)
        }
      }
      await this.write(now)
    } catch (error) {
      this.logger.warn(
        `Batch refresh failed: ${(error as Error)?.message ?? error}`,
      )
      this.markFailed(ids)
    }
  }

  async retryFailed(): Promise<number> {
    const ids = [...this.failed.values()]
    this.failed.clear()
    if (ids.length > 0) await this.refresh(ids)
    return ids.length
  }

  async recompute(batchIds: string[]): Promise<void> {
    await this.write(await this.loadBatches(batchIds))
  }

  async recomputeStaleProcessing(now = new Date()): Promise<number> {
    const lookback = new Date(now.getTime() - STALE_PROCESSING_LOOKBACK_MS)
    const staleBefore = new Date(now.getTime() - STALE_PROCESSING_MS)
    const stale = await this.batchRepository
      .createQueryBuilder('batch')
      .select(['batch._id'])
      .where('batch.status = :status', { status: 'processing' })
      .andWhere('batch.createdAt >= :lookback', { lookback })
      .andWhere(
        '(batch.statusCheckedAt IS NULL OR batch.statusCheckedAt < :staleBefore)',
        { staleBefore },
      )
      .take(STALE_PROCESSING_LIMIT)
      .getMany()
    if (stale.length > 0) {
      await this.recompute(stale.map((batch) => batch._id))
    }
    return stale.length
  }

  private uniqueIds(batchIds: unknown[]): string[] {
    return [...new Set(batchIds.map(toId).filter((id): id is string => !!id))]
  }

  private markFailed(ids: string[]) {
    for (const id of ids) this.failed.set(id, id)
  }

  private loadBatches(ids: string[]): Promise<BatchState[]> {
    if (ids.length === 0) return Promise.resolve([])
    return this.batchRepository.find({
      where: { _id: In(ids) },
      select: {
        _id: true,
        recipientCount: true,
        status: true,
        completedAt: true,
      },
    })
  }

  private async write(batches: BatchState[]): Promise<void> {
    if (batches.length === 0) return
    const checkedAt = new Date()
    const rows = await this.smsRepository
      .createQueryBuilder('sms')
      .select('sms.smsBatch', 'batch')
      .addSelect('sms.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .where('sms.smsBatch IN (:...ids)', {
        ids: batches.map((batch) => batch._id),
      })
      .groupBy('sms.smsBatch')
      .addGroupBy('sms.status')
      .getRawMany<{ batch: string; status: string | null; count: string }>()

    const byBatch = new Map<string, Array<{ _id: string | null; n: number }>>()
    for (const row of rows) {
      const list = byBatch.get(row.batch) ?? []
      list.push({ _id: row.status, n: Number(row.count) })
      byBatch.set(row.batch, list)
    }

    for (const batch of batches) {
      const values = this.updateFor(
        batch,
        byBatch.get(batch._id) ?? [],
        checkedAt,
      )
      await this.batchRepository
        .createQueryBuilder()
        .update(SmsBatchEntity)
        .set(values)
        .where('_id = :id', { id: batch._id })
        .andWhere(
          '(status_checked_at IS NULL OR status_checked_at <= :checkedAt)',
          { checkedAt },
        )
        .execute()
    }
  }

  private updateFor(
    batch: BatchState,
    rows: Array<{ _id: string | null; n: number }>,
    checkedAt: Date,
  ): Partial<SmsBatchEntity> {
    const { total, status, ...counts } = summarizeBatch(
      countMessageStatuses(rows),
    )
    if (total === 0) {
      return {
        ...(batch.status === 'processing' ? { status: 'unknown' } : {}),
        statusCheckedAt: checkedAt,
      }
    }
    if (status === 'processing') {
      return {
        status,
        ...counts,
        statusCheckedAt: checkedAt,
        completedAt: null,
      }
    }
    return {
      status,
      ...counts,
      statusCheckedAt: checkedAt,
      completedAt:
        batch.status === status && batch.completedAt
          ? batch.completedAt
          : checkedAt,
    }
  }

  private schedule(batchId: string) {
    if (this.timers.has(batchId)) return
    const timer = setTimeout(() => {
      this.timers.delete(batchId)
      this.recompute([batchId]).catch((error) => {
        this.logger.warn(`Batch ${batchId} recompute failed: ${error?.message}`)
        this.markFailed([batchId])
      })
    }, LARGE_BATCH_REFRESH_MS)
    timer.unref?.()
    this.timers.set(batchId, timer)
  }
}
