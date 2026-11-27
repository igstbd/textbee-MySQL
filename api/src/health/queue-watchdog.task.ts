import { Injectable, Logger } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import { BackgroundQueueService } from '../database/background-queue.service'
import { MonitoredJob, pingJob } from '../common/job-monitor'
import { withTimeout } from './health.service'
import { findQueueProblems } from './queue-health'

const WATCHED_QUEUES = ['sms', 'webhook-delivery', 'billing-notifications']

/**
 * Every minute, reports the queues as healthy only when no job is stuck
 * active and nothing has waited too long. A stalled worker then shows up as
 * a missed ping within minutes.
 */
@Injectable()
export class QueueWatchdogTask {
  private readonly logger = new Logger(QueueWatchdogTask.name)

  constructor(private readonly queue: BackgroundQueueService) {}

  @Cron(CronExpression.EVERY_MINUTE, { waitForCompletion: true })
  async run() {
    let problems: string[]
    try {
      const snapshots = await withTimeout(
        this.queue.queueSnapshots(WATCHED_QUEUES),
        'queue watchdog',
      )
      problems = findQueueProblems(snapshots, Date.now())
    } catch (error) {
      this.logger.error(
        `Queue watchdog could not read MySQL queues: ${error?.message ?? error}`,
      )
      return
    }

    if (problems.length > 0) {
      this.logger.warn(`Queue watchdog: ${problems.join('; ')}`)
      return
    }

    pingJob(MonitoredJob.queueWatchdog)
  }
}
