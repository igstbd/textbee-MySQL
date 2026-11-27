import { Module } from '@nestjs/common'
import { HealthController } from './health.controller'
import { HealthService } from './health.service'
import { QueueWatchdogTask } from './queue-watchdog.task'

@Module({
  controllers: [HealthController],
  providers: [HealthService, QueueWatchdogTask],
})
export class HealthModule {}
