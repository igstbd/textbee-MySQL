import { Global, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { BackgroundJobEntity } from './entities/background-job.entity'
import { BackgroundQueueService } from './background-queue.service'
import { MysqlAdvisoryLockService } from './mysql-advisory-lock.service'

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([BackgroundJobEntity])],
  providers: [BackgroundQueueService, MysqlAdvisoryLockService],
  exports: [BackgroundQueueService, MysqlAdvisoryLockService],
})
export class BackgroundQueueModule {}
