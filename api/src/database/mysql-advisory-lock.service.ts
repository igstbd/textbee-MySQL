import { Injectable } from '@nestjs/common'
import { DataSource, QueryRunner } from 'typeorm'

export interface MySqlAdvisoryLock {
  release(): Promise<void>
}

@Injectable()
export class MysqlAdvisoryLockService {
  constructor(private readonly dataSource: DataSource) {}

  async tryAcquire(name: string): Promise<MySqlAdvisoryLock | null> {
    const runner = this.dataSource.createQueryRunner()
    await runner.connect()
    try {
      const result = await runner.query('SELECT GET_LOCK(?, 0) AS acquired', [
        name,
      ])
      if (Number(result[0]?.acquired) !== 1) {
        await runner.release()
        return null
      }
      return this.lock(runner, name)
    } catch (error) {
      await runner.release()
      throw error
    }
  }

  private lock(runner: QueryRunner, name: string): MySqlAdvisoryLock {
    let released = false
    return {
      release: async () => {
        if (released) return
        released = true
        try {
          await runner.query('SELECT RELEASE_LOCK(?)', [name])
        } finally {
          await runner.release()
        }
      },
    }
  }
}
