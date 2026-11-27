import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { AccessFootprintEntity } from '../database/entities/access-footprint.entity'
import { AccessFootprintService } from './access-footprint.service'

const ORIGINAL_ENV = { ...process.env }
function restoreEnv(key: string) {
  if (ORIGINAL_ENV[key] === undefined) delete process.env[key]
  else process.env[key] = ORIGINAL_ENV[key]
}

describe('AccessFootprintService with MySQL', () => {
  let service: AccessFootprintService
  let footprintRepository: {
    countBy: jest.Mock
    create: jest.Mock
    findOneBy: jest.Mock
    save: jest.Mock
  }
  let dataSource: { query: jest.Mock }

  const flush = () => new Promise((resolve) => setImmediate(resolve))
  const request = (overrides: Record<string, any> = {}) => ({
    user: { _id: '0123456789abcdef01234567', access: { addressesSeen: 3 } },
    ip: '203.0.113.9',
    originalUrl: '/api/v1/gateway/devices',
    headers: { 'user-agent': 'curl/8.4.0' },
    ...overrides,
  })

  beforeEach(async () => {
    footprintRepository = {
      countBy: jest.fn().mockResolvedValue(0),
      create: jest.fn((value) => value),
      findOneBy: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (value) => value),
    }
    dataSource = { query: jest.fn().mockResolvedValue([]) }
    const moduleRef = await Test.createTestingModule({
      providers: [
        AccessFootprintService,
        {
          provide: getRepositoryToken(AccessFootprintEntity),
          useValue: footprintRepository,
        },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile()
    service = moduleRef.get(AccessFootprintService)
  })

  afterEach(() => {
    restoreEnv('ACCESS_FOOTPRINTS')
    restoreEnv('TRUSTED_PROXY')
  })

  it('stores the first origin and adds it to the MySQL account summary', async () => {
    process.env.TRUSTED_PROXY = 'cloudflare'
    service.record({
      request: request({
        headers: {
          'user-agent': 'curl/8.4.0',
          'cf-connecting-ip': '203.0.113.9',
          'cf-ipcountry': 'DE',
        },
        apiKey: { _id: 'abcdefabcdefabcdefabcdef' },
      }),
    })
    await flush()

    expect(footprintRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        user: '0123456789abcdef01234567',
        channel: 'api',
        ip: '203.0.113.9',
        country: 'DE',
        client: 'curl',
        apiKey: 'abcdefabcdefabcdefabcdef',
        firstSeenAt: expect.any(Date),
        lastSeenAt: expect.any(Date),
      }),
    )
    expect(dataSource.query).toHaveBeenCalledTimes(1)
    expect(dataSource.query.mock.calls[0][0]).toContain('JSON_ARRAY_APPEND')
    expect(dataSource.query.mock.calls[0][1]).toContain(
      '0123456789abcdef01234567',
    )
  })

  it('caches a recently seen origin and avoids another database write', async () => {
    service.record({ request: request() })
    await flush()
    service.record({ request: request() })
    await flush()

    expect(footprintRepository.save).toHaveBeenCalledTimes(1)
    expect(dataSource.query).toHaveBeenCalledTimes(1)
  })

  it('refreshes known origins without incrementing the distinct-origin count', async () => {
    footprintRepository.findOneBy.mockResolvedValue({
      _id: 'abcdefabcdefabcdefabcdef',
      user: '0123456789abcdef01234567',
      channel: 'api',
      ip: '203.0.113.9',
      firstSeenAt: new Date('2026-01-01T00:00:00Z'),
    })
    service.record({ request: request() })
    await flush()

    expect(footprintRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        firstSeenAt: new Date('2026-01-01T00:00:00Z'),
      }),
    )
    expect(dataSource.query.mock.calls[0][1][0]).toBe(0)
  })

  it('stops inserting new origins at the configured per-channel ceiling', async () => {
    footprintRepository.countBy.mockResolvedValue(1000)
    service.record({
      request: request({
        user: {
          _id: '0123456789abcdef01234567',
          access: { addressesSeen: 1000 },
        },
      }),
    })
    await flush()

    expect(footprintRepository.countBy).toHaveBeenCalledWith({
      user: '0123456789abcdef01234567',
      channel: 'api',
    })
    expect(footprintRepository.save).not.toHaveBeenCalled()
    expect(dataSource.query).not.toHaveBeenCalled()
  })

  it('does not record an unauthenticated or invalid-address request', async () => {
    service.record({ request: request({ user: undefined }) })
    service.record({ request: request({ ip: 'not-an-address' }) })
    await flush()

    expect(footprintRepository.save).not.toHaveBeenCalled()
  })
})
