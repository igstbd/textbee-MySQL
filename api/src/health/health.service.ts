import { Injectable } from '@nestjs/common'
import { DataSource } from 'typeorm'
import { BackgroundQueueService } from '../database/background-queue.service'

export const PROBE_TIMEOUT_MS = 5_000

export type DependencyState = 'ok' | 'error'

export interface HealthResult {
  status: 'ok' | 'error'
  mysql: DependencyState
  queue: DependencyState
}

export function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  let timer: NodeJS.Timeout
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} probe timed out`)),
      PROBE_TIMEOUT_MS,
    )
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

@Injectable()
export class HealthService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly backgroundQueue: BackgroundQueueService,
  ) {}

  async check(): Promise<HealthResult> {
    const [mysql, queue] = await Promise.all([
      this.probeMysql(),
      this.probeQueue(),
    ])
    return {
      status: mysql === 'ok' && queue === 'ok' ? 'ok' : 'error',
      mysql,
      queue,
    }
  }

  private async probeMysql(): Promise<DependencyState> {
    try {
      await withTimeout(this.dataSource.query('SELECT 1'), 'mysql')
      return 'ok'
    } catch {
      return 'error'
    }
  }

  private async probeQueue(): Promise<DependencyState> {
    try {
      await withTimeout(
        this.backgroundQueue.queueSnapshots([
          'sms',
          'webhook-delivery',
          'billing-notifications',
        ]),
        'mysql queue',
      )
      return 'ok'
    } catch {
      return 'error'
    }
  }
}
