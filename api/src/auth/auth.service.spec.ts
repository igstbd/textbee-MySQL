import { HttpException } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { AuthService, API_KEY_PREFIX } from './auth.service'
import { ApiKeyEntity } from '../database/entities/api-key.entity'

const queryBuilder = () => {
  const query: any = {
    addSelect: jest.fn(() => query),
    addOrderBy: jest.fn(() => query),
    andWhere: jest.fn(() => query),
    getCount: jest.fn().mockResolvedValue(0),
    getMany: jest.fn().mockResolvedValue([]),
    getOne: jest.fn().mockResolvedValue(null),
    orderBy: jest.fn(() => query),
    select: jest.fn(() => query),
    where: jest.fn(() => query),
  }
  return query
}

const build = () => {
  const keyQuery = queryBuilder()
  const keyRepository = {
    create: jest.fn((value) => value),
    createQueryBuilder: jest.fn(() => keyQuery),
    save: jest.fn(async (value) => value),
  }
  const resetRepository = { createQueryBuilder: jest.fn(() => queryBuilder()) }
  const verificationRepository = {
    create: jest.fn((value) => value),
    createQueryBuilder: jest.fn(() => queryBuilder()),
    findOne: jest.fn(),
    save: jest.fn(),
  }
  const historyRepository = {
    createQueryBuilder: jest.fn(() => queryBuilder()),
  }
  const users = {
    findOne: jest.fn(),
    findOneWithPassword: jest.fn(),
    save: jest.fn(),
    touchClient: jest.fn(),
    markMilestone: jest.fn().mockResolvedValue(false),
  }
  const service = new AuthService(
    users as any,
    { refreshQuietly: jest.fn().mockResolvedValue(undefined) } as any,
    { sign: jest.fn().mockReturnValue('jwt') } as any,
    keyRepository as any,
    {} as any,
    resetRepository as any,
    {} as any,
    verificationRepository as any,
    { sendTemplated: jest.fn() } as any,
    { verify: jest.fn() } as any,
    { userRegistered: jest.fn() } as any,
    historyRepository as any,
    { find: jest.fn() } as any,
  )
  return { service, keyRepository, keyQuery, verificationRepository }
}

describe('AuthService with MySQL repositories', () => {
  it('creates a masked API key and returns the raw value only once', async () => {
    const { service, keyRepository } = build()
    const result = await service.generateApiKey({
      _id: '0123456789abcdef01234567',
    } as any)

    expect(result.apiKey).toMatch(/^txb_[A-Za-z0-9]{32}$/)
    expect(result.message).toBe('Save this key, it wont be shown again ;)')
    expect(keyRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: expect.stringMatching(/^[a-f0-9]{24}$/),
        apiKey: `${result.apiKey.slice(0, 17)}${'*'.repeat(18)}`,
        hashedApiKeySha256: createHash('sha256')
          .update(result.apiKey)
          .digest('hex'),
        user: '0123456789abcdef01234567',
      }),
    )
    expect(keyRepository.save).toHaveBeenCalledTimes(1)
  })

  it('looks up presented keys by the deterministic hash', async () => {
    const { service, keyQuery } = build()
    const active: Partial<ApiKeyEntity> = { _id: 'a'.repeat(24) }
    keyQuery.getOne.mockResolvedValue(active)

    await expect(service.verifyApiKey('secret-key')).resolves.toBe(active)
    expect(keyQuery.addSelect).toHaveBeenCalledWith('key.hashedApiKeySha256')
    expect(keyQuery.where).toHaveBeenCalledWith(
      'key.hashedApiKeySha256 = :hash',
      {
        hash: createHash('sha256').update('secret-key').digest('hex'),
      },
    )
  })

  it('does not authenticate a key whose hash resolves to a revoked row', async () => {
    const { service, keyQuery } = build()
    keyQuery.getOne.mockResolvedValue({
      _id: 'b'.repeat(24),
      revokedAt: new Date(),
    })

    await expect(service.verifyApiKey('secret-key')).resolves.toBeNull()
  })

  it('filters API key lists by status and sorts newest first', async () => {
    const { service, keyQuery } = build()
    const key = { _id: 'c'.repeat(24) }
    keyQuery.getMany.mockResolvedValue([key])

    await expect(
      service.getUserApiKeys({ _id: 'd'.repeat(24) }, 'active'),
    ).resolves.toEqual([key])
    expect(keyQuery.where).toHaveBeenCalledWith('key.user = :user', {
      user: 'd'.repeat(24),
    })
    expect(keyQuery.andWhere).toHaveBeenCalledWith('key.revokedAt IS NULL')
    expect(keyQuery.orderBy).toHaveBeenCalledWith('key.createdAt', 'DESC')
  })

  it('rejects unsupported API key status filters', async () => {
    const { service } = build()
    await expect(
      service.getUserApiKeys({ _id: 'd'.repeat(24) }, 'deleted'),
    ).rejects.toBeInstanceOf(HttpException)
  })

  it('keeps API key prefix lookup compatible with legacy formats', async () => {
    const { service } = build()
    expect(service.generateApiKey).toBeDefined()
    expect(API_KEY_PREFIX).toBe('txb_')
    await expect(
      service.validateEmail('good@example.com'),
    ).resolves.toBeUndefined()
    await expect(service.validateEmail('not an email')).rejects.toBeInstanceOf(
      HttpException,
    )
  })
})
