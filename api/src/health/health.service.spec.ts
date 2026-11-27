import { HealthService } from './health.service'

function makeService({
  mysql = jest.fn().mockResolvedValue([{ 1: 1 }]),
  queueSnapshots = jest.fn().mockResolvedValue([]),
} = {}) {
  return new HealthService(
    { query: mysql } as never,
    { queueSnapshots } as never,
  )
}

describe('HealthService', () => {
  it('is ok when MySQL and its queue table answer', async () => {
    await expect(makeService().check()).resolves.toEqual({
      status: 'ok',
      mysql: 'ok',
      queue: 'ok',
    })
  })

  it('reports a queue dependency failure without throwing', async () => {
    const service = makeService({
      queueSnapshots: jest.fn().mockRejectedValue(new Error('query failed')),
    })
    await expect(service.check()).resolves.toEqual({
      status: 'error',
      mysql: 'ok',
      queue: 'error',
    })
  })

  it('reports a MySQL failure without throwing', async () => {
    const service = makeService({
      mysql: jest.fn().mockRejectedValue(new Error('not connected')),
    })
    await expect(service.check()).resolves.toEqual({
      status: 'error',
      mysql: 'error',
      queue: 'ok',
    })
  })
})
