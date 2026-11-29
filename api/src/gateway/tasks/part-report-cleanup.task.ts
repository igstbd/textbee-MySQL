import { Injectable, Logger } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import { InjectRepository } from '@nestjs/typeorm'
import { LessThan, Repository } from 'typeorm'
import { SmsPartReportEntity } from '../../database/entities/gateway.entity'

// A part report is diagnostic detail, not history. One is kept for 90 days
// after it arrived, then a daily cron job removes it.
export const PART_REPORT_TTL_MS = 90 * 24 * 60 * 60 * 1000

@Injectable()
export class PartReportCleanupTask {
  private readonly logger = new Logger(PartReportCleanupTask.name)

  constructor(
    @InjectRepository(SmsPartReportEntity)
    private readonly partReportRepository: Repository<SmsPartReportEntity>,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async cleanup(): Promise<void> {
    try {
      const cutoff = new Date(Date.now() - PART_REPORT_TTL_MS)
      const result = await this.partReportRepository.delete({
        receivedAt: LessThan(cutoff),
      })
      if (result.affected) {
        this.logger.log(`Removed ${result.affected} expired SMS part reports`)
      }
    } catch (error) {
      this.logger.error('Could not remove expired SMS part reports', error)
    }
  }
}
