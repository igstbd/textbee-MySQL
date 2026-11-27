import { HttpException } from '@nestjs/common'
import { Repository } from 'typeorm'
import { UserEntity } from '../database/entities/user.entity'
import { UsersService } from './users.service'

const WINDOWS_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36'

describe('UsersService with MySQL', () => {
  let service: UsersService
  let repository: {
    create: jest.Mock
    createQueryBuilder: jest.Mock
    save: jest.Mock
    update: jest.Mock
  }
  let query: any

  beforeEach(() => {
    query = {
      addOrderBy: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 1 }),
      getMany: jest.fn().mockResolvedValue([]),
      getOne: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      update: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
    }

    repository = {
      create: jest.fn((user: Partial<UserEntity>) => user),
      createQueryBuilder: jest.fn(() => query),
      save: jest.fn(async (user: Partial<UserEntity>) => user),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    }
    service = new UsersService(repository as unknown as Repository<UserEntity>)
  })

  it('creates a normalized account with signup metadata and defaults', async () => {
    await service.create({
      name: 'Ada',
      email: 'Ada@Example.com ',
      attribution: { first: { source: 'meta', campaign: 'c1' } },
      userAgent: WINDOWS_CHROME,
      country: 'DE',
    })

    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        _id: expect.stringMatching(/^[a-f0-9]{24}$/),
        email: 'ada@example.com',
        signupSource: 'meta',
        signupDevice: 'desktop',
        signupCountry: 'DE',
        marketingOptIn: false,
        access: { countries: [], channels: [], addressesSeen: 0 },
        milestones: {},
        rollup: {},
        onboarding: { currentStepId: 'verify_email', skippedStepIds: [] },
        client: {
          signup: expect.objectContaining({ browser: 'chrome' }),
          last: expect.objectContaining({ browser: 'chrome' }),
        },
      }),
    )
    expect(repository.save).toHaveBeenCalledTimes(1)
  })

  it('maps MySQL duplicate-key errors to the existing API error', async () => {
    repository.save!.mockRejectedValueOnce({ code: 'ER_DUP_ENTRY' })

    const error = service
      .create({ name: 'Ada', email: 'ada@example.com' })
      .catch((cause) => cause as HttpException)

    await expect(error).resolves.toMatchObject({
      response: { error: 'user exists with the same email' },
      status: 400,
    })
  })

  it('rethrows non-duplicate database errors', async () => {
    const error = new Error('database unavailable')
    repository.save!.mockRejectedValueOnce(error)

    await expect(
      service.create({ name: 'Ada', email: 'ada@example.com' }),
    ).rejects.toBe(error)
  })

  it('links Google only when the email and unlinked state still match', async () => {
    await expect(
      service.linkGoogleAccount(
        '0123456789abcdef01234567',
        'ada@example.com',
        'google-id',
        {
          verifiedAt: new Date('2026-01-01T00:00:00.000Z'),
          removePassword: true,
        },
      ),
    ).resolves.toBe(true)

    expect(query.update).toHaveBeenCalledWith(UserEntity)
    expect(query.set).toHaveBeenCalledWith(
      expect.objectContaining({
        googleId: 'google-id',
        emailVerifiedAt: expect.any(Date),
        password: null,
      }),
    )
    expect(query.where).toHaveBeenCalledWith('_id = :id', {
      id: '0123456789abcdef01234567',
    })
    expect(query.andWhere).toHaveBeenNthCalledWith(1, 'email = :email', {
      email: 'ada@example.com',
    })
    expect(query.andWhere).toHaveBeenNthCalledWith(2, 'googleId IS NULL')
    expect(query.andWhere).toHaveBeenNthCalledWith(3, 'emailVerifiedAt IS NULL')
  })

  it('returns false when the conditional Google update changes no row', async () => {
    query.execute.mockResolvedValueOnce({ affected: 0 })

    await expect(
      service.linkGoogleAccount(
        '0123456789abcdef01234567',
        'ada@example.com',
        'google-id',
      ),
    ).resolves.toBe(false)
  })

  it('sets a milestone once using a conditional JSON update', async () => {
    await expect(
      service.markMilestone('0123456789abcdef01234567', 'firstSmsAt'),
    ).resolves.toBe(true)

    expect(query.set).toHaveBeenCalledWith({
      milestones: expect.any(Function),
    })
    expect(query.andWhere).toHaveBeenCalledWith(
      "JSON_CONTAINS_PATH(milestones, 'one', '$.firstSmsAt') = 0",
    )

    query.execute.mockResolvedValueOnce({ affected: 0 })
    await expect(
      service.markMilestone('0123456789abcdef01234567', 'firstSmsAt'),
    ).resolves.toBe(false)
  })

  it('marks email verified only for the current unverified address', async () => {
    await expect(
      service.markEmailVerified('0123456789abcdef01234567', 'ada@example.com'),
    ).resolves.toBe(true)

    expect(query.update).toHaveBeenCalledWith(UserEntity)
    expect(query.set).toHaveBeenCalledWith({
      emailVerifiedAt: expect.any(Date),
    })
    expect(query.where).toHaveBeenCalledWith('_id = :id AND email = :email', {
      id: '0123456789abcdef01234567',
      email: 'ada@example.com',
    })
    expect(query.andWhere).toHaveBeenCalledWith('emailVerifiedAt IS NULL')
  })

  it('updates only the last client details on an existing account', () => {
    const user = {
      _id: '0123456789abcdef01234567',
      email: 'ada@example.com',
      role: 'REGULAR',
      isBanned: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      client: { signup: { browser: 'firefox' } },
    } as UserEntity

    service.touchClient(user, WINDOWS_CHROME)

    expect(user.client).toMatchObject({
      signup: { browser: 'firefox' },
      last: { browser: 'chrome', os: 'windows' },
    })
  })

  it('persists onboarding changes as a JSON value', async () => {
    const user = {
      _id: '0123456789abcdef01234567',
      email: 'ada@example.com',
      role: 'REGULAR',
      isBanned: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      onboarding: { currentStepId: 'verify_email', skippedStepIds: [] },
    } as UserEntity
    query.getOne.mockResolvedValueOnce(user)

    const saved = await service.updateOnboarding(
      { skipStepId: 'choose_plan' },
      user,
    )

    expect(saved.onboarding).toMatchObject({
      currentStepId: 'first_message',
      skippedStepIds: ['choose_plan'],
    })
    expect(repository.save).toHaveBeenCalledWith(user)
  })
})
