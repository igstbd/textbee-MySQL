import { Injectable, Logger } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import { InjectRepository } from '@nestjs/typeorm'
import { In, Repository } from 'typeorm'
import {
  SmsBatchEntity,
  SmsEntity,
} from '../../database/entities/gateway.entity'
import { UserEntity } from '../../database/entities/user.entity'
import { SmsBatchStatusService } from '../sms-batch-status.service'
import {
  SEND_TIMEOUT_ERROR_CODE,
  SEND_TIMEOUT_MESSAGE,
  STATUS_TIMEOUT_DISPATCHED_MESSAGE,
  STATUS_TIMEOUT_PENDING_MESSAGE,
  capErrorHistory,
  errorHistoryEntry,
  storedErrorHistory,
} from '../error-history'
import { finalFailureEnabled } from '../push-ownership'
import { WebhookService } from '../../webhook/webhook.service'
import { WebhookEvent } from '../../webhook/webhook-event.enum'
import { MonitoredJob, pingJob } from '../../common/job-monitor'

// Rows expired per round, and rounds per run
export const EXPIRE_CHUNK_SIZE = 5000
const EXPIRE_MAX_ROUNDS = 20

// A message whose push never went out, and a batch still pending
export const PENDING_TIMEOUT_MINUTES = 20
// One hour past the window in which a phone may still claim a message
export const FINAL_FAILURE_AFTER_MS = 73 * 60 * 60 * 1000
const FINAL_FAILURE_CHUNK_SIZE = 500
const DEFAULT_DISPATCHED_TIMEOUT_MINUTES = 120

// A pushed message may wait behind a long queue on the phone, so it gets
// longer before it turns unknown. Read on every run.
export function dispatchedTimeoutMinutes(): number {
  const parsed = Number.parseInt(process.env.SMS_DISPATCHED_TIMEOUT_MINUTES ?? '', 10)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_DISPATCHED_TIMEOUT_MINUTES
  }
  return Math.max(PENDING_TIMEOUT_MINUTES, parsed)
}

function minutesAgo(minutes: number): Date {
  return new Date(Date.now() - minutes * 60 * 1000)
}

@Injectable()
export class SmsStatusUpdateTask {
  private readonly logger = new Logger(SmsStatusUpdateTask.name)

  constructor(
    @InjectRepository(SmsEntity)
    private readonly smsRepository: Repository<SmsEntity>,
    @InjectRepository(SmsBatchEntity)
    private readonly batchRepository: Repository<SmsBatchEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    private readonly batchStatus: SmsBatchStatusService,
    private readonly webhookService: WebhookService,
  ) {}

  /**
   * Cron job that runs every 5 minutes. It marks messages unknown when they
   * stay pending for 20 minutes, or dispatched for SMS_DISPATCHED_TIMEOUT_MINUTES
   * (default 120), with no status update. Pending batches expire after 20 minutes.
   */
  @Cron(CronExpression.EVERY_5_MINUTES, { waitForCompletion: true })
  async handlePendingSmsTimeout() {
    this.logger.log('Running cron job to update stale pending and dispatched SMS messages')

    const pendingCutoff = minutesAgo(PENDING_TIMEOUT_MINUTES)
    const dispatchedCutoff = minutesAgo(dispatchedTimeoutMinutes())

    try {
      const pendingCount = await this.expireMessages(
        'pending',
        pendingCutoff,
        STATUS_TIMEOUT_PENDING_MESSAGE,
      )
      this.logger.log(
        `Updated ${pendingCount} SMS messages from 'pending' to 'unknown' status`,
      )

      const dispatchedCount = await this.expireMessages(
        'dispatched',
        dispatchedCutoff,
        STATUS_TIMEOUT_DISPATCHED_MESSAGE,
      )
      this.logger.log(
        `Updated ${dispatchedCount} SMS messages from 'dispatched' to 'unknown' status`,
      )

      if (finalFailureEnabled()) {
        try {
          const failedCount = await this.failUnclaimedMessages()
          this.logger.log(
            `Updated ${failedCount} SMS messages that no phone collected to 'failed' status`,
          )
        } catch (error) {
          this.logger.error('Error failing SMS messages no phone collected', error)
        }
      }

      const batchResult = await this.batchRepository
        .createQueryBuilder()
        .update(SmsBatchEntity)
        .set({ status: 'unknown', error: STATUS_TIMEOUT_PENDING_MESSAGE })
        .where('status = :status', { status: 'pending' })
        .andWhere('created_at < :pendingCutoff', { pendingCutoff })
        .execute()
      this.logger.log(
        `Updated ${batchResult.affected ?? 0} SMS batches from 'pending' to 'unknown' status`,
      )

      const retried = await this.batchStatus.retryFailed()
      const swept = await this.batchStatus.recomputeStaleProcessing()
      this.logger.log(
        `Retried ${retried} SMS batches and recalculated ${swept} still in 'processing'`,
      )
      pingJob(MonitoredJob.smsStatusSweep)
    } catch (error) {
      this.logger.error('Error updating stale pending SMS messages', error)
    }
  }

  private async failUnclaimedMessages(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - FINAL_FAILURE_AFTER_MS)
    let modified = 0

    for (let round = 0; round < EXPIRE_MAX_ROUNDS; round++) {
      const rows = await this.smsRepository
        .createQueryBuilder('sms')
        .addSelect('sms.metadata')
        .where('sms.status IN (:...statuses)', {
          statuses: ['pending', 'unknown'],
        })
        .andWhere('sms.requestedAt < :cutoff', { cutoff })
        .andWhere(
          "(JSON_UNQUOTE(JSON_EXTRACT(sms.metadata, '$.claimableAt')) < :cutoffText)",
          { cutoffText: cutoff.toISOString() },
        )
        .andWhere(
          "COALESCE(JSON_CONTAINS_PATH(sms.metadata, 'one', '$.handedTo'), 0) = 0",
        )
        .andWhere(
          "COALESCE(JSON_CONTAINS_PATH(sms.metadata, 'one', '$.fcmMessageId'), 0) = 0",
        )
        .andWhere(
          '(sms.dispatchDueAt IS NULL OR sms.dispatchDueAt < :cutoff)',
          { cutoff },
        )
        .take(FINAL_FAILURE_CHUNK_SIZE)
        .getMany()
      if (rows.length === 0) break

      const failedAt = new Date()
      const failed: SmsEntity[] = []
      for (const sms of rows) {
        const result = await this.smsRepository
          .createQueryBuilder()
          .update(SmsEntity)
          .set({
            status: 'failed',
            failedAt,
            errorCode: SEND_TIMEOUT_ERROR_CODE,
            errorMessage: SEND_TIMEOUT_MESSAGE,
            issueHistory: this.appendHistory(sms, failedAt),
            metadata: {
              ...(sms.metadata ?? {}),
              errorHistory: this.appendHistory(sms, failedAt),
            },
          })
          .where('_id = :id', { id: sms._id })
          .andWhere('status IN (:...statuses)', {
            statuses: ['pending', 'unknown'],
          })
          .andWhere('requested_at < :cutoff', { cutoff })
          .andWhere(
            "COALESCE(JSON_CONTAINS_PATH(metadata, 'one', '$.handedTo'), 0) = 0",
          )
          .andWhere(
            "COALESCE(JSON_CONTAINS_PATH(metadata, 'one', '$.fcmMessageId'), 0) = 0",
          )
          .andWhere(
            "JSON_UNQUOTE(JSON_EXTRACT(metadata, '$.claimableAt')) < :cutoffText",
            { cutoffText: cutoff.toISOString() },
          )
          .andWhere(
            '(dispatch_due_at IS NULL OR dispatch_due_at < :cutoff)',
            { cutoff },
          )
          .execute()
        if (result.affected) {
          modified += result.affected
          failed.push(sms)
        }
      }

      const users = await this.userRepository.find({
        where: { _id: In([...new Set(failed.map((sms) => sms.user))]) },
      })
      const usersById = new Map(users.map((user) => [user._id, user]))
      for (const sms of failed) {
        const user = usersById.get(sms.user)
        if (!user) continue
        await this.webhookService
          .deliverNotification({
            sms: Object.assign(sms, {
              status: 'failed',
              failedAt,
              errorCode: SEND_TIMEOUT_ERROR_CODE,
              errorMessage: SEND_TIMEOUT_MESSAGE,
            }),
            user,
            event: WebhookEvent.MESSAGE_FAILED,
          })
          .catch((error) =>
            this.logger.warn(
              `Webhook delivery failed for SMS ${sms._id}`,
              error?.message,
            ),
          )
      }
      await this.batchStatus.refresh(failed.map((sms) => sms.smsBatch))

      if (rows.length < FINAL_FAILURE_CHUNK_SIZE) break
    }
    return modified
  }

  private appendHistory(sms: SmsEntity, at: Date) {
    const entry = errorHistoryEntry(
      { code: SEND_TIMEOUT_ERROR_CODE, message: SEND_TIMEOUT_MESSAGE, source: 'server' },
      at,
    )
    return entry
      ? capErrorHistory([...storedErrorHistory(sms), entry])
      : storedErrorHistory(sms)
  }

  private async expireMessages(
    status: 'pending' | 'dispatched',
    cutoff: Date,
    errorMessage: string,
  ): Promise<number> {
    let modified = 0
    for (let round = 0; round < EXPIRE_MAX_ROUNDS; round++) {
      const query = this.smsRepository
        .createQueryBuilder('sms')
        .addSelect('sms.metadata')
        .select(['sms._id', 'sms.smsBatch', 'sms.metadata'])
        .where('sms.status = :status', { status })
      if (status === 'pending') {
        query
          .andWhere('sms.requestedAt < :cutoff', { cutoff })
          .andWhere(
            '(sms.dispatchDueAt IS NULL OR sms.dispatchDueAt < :cutoff)',
            { cutoff },
          )
      } else {
        query.andWhere('sms.dispatchedAt < :cutoff', { cutoff })
      }
      const rows = await query.take(EXPIRE_CHUNK_SIZE).getMany()
      if (rows.length === 0) break

      const timedOutAt = new Date()
      const updates = await Promise.all(
        rows.map(async (sms) => {
          const metadata = { ...(sms.metadata ?? {}), statusTimedOutAt: timedOutAt }
          const qb = this.smsRepository
            .createQueryBuilder()
            .update(SmsEntity)
            .set({ status: 'unknown', errorMessage, metadata: metadata as any })
            .where('_id = :id', { id: sms._id })
            .andWhere('status = :status', { status })
          if (status === 'pending') {
            qb.andWhere('requested_at < :cutoff', { cutoff }).andWhere(
              '(dispatch_due_at IS NULL OR dispatch_due_at < :cutoff)',
              { cutoff },
            )
          } else {
            qb.andWhere('dispatched_at < :cutoff', { cutoff })
          }
          return qb.execute()
        }),
      )
      modified += updates.reduce((count, result) => count + (result.affected ?? 0), 0)
      await this.batchStatus.refresh(rows.map((row) => row.smsBatch))

      if (rows.length < EXPIRE_CHUNK_SIZE) break
    }
    return modified
  }
}
