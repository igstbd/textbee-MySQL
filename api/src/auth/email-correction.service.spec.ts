import { HttpException } from '@nestjs/common'
import * as bcrypt from 'bcryptjs'
import { EmailCorrectionService } from './email-correction.service'

const USER_ID = '0123456789abcdef01234567'
const PASSWORD = 'right-password'

const queryBuilder = (values: Record<string, any> = {}) => {
  const query: any = {
    addSelect: jest.fn(() => query),
    andWhere: jest.fn(() => query),
    execute: jest.fn().mockResolvedValue({ affected: 1 }),
    getCount: jest.fn().mockResolvedValue(0),
    getOne: jest.fn().mockResolvedValue(null),
    set: jest.fn(() => query),
    update: jest.fn(() => query),
    where: jest.fn(() => query),
    ...values,
  }
  return query
}

const build = (overrides: Record<string, unknown> = {}) => {
  const user = {
    _id: USER_ID,
    email: 'bob@gmail.con',
    password: bcrypt.hashSync(PASSWORD, 4),
    role: 'REGULAR',
    isBanned: false,
    meta: {},
    ...overrides,
  }
  const userQuery = queryBuilder({ getOne: jest.fn().mockResolvedValue(user) })
  const userRepository = {
    createQueryBuilder: jest.fn(() => userQuery),
    existsBy: jest.fn().mockResolvedValue(false),
  }
  const historyQuery = queryBuilder()
  const emailHistoryRepository = {
    create: jest.fn((value) => value),
    createQueryBuilder: jest.fn(() => historyQuery),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
    save: jest.fn(async (value) => ({
      ...value,
      _id: 'abcdefabcdefabcdefabcdef',
    })),
  }
  const verificationQuery = queryBuilder()
  const passwordResetQuery = queryBuilder()
  const emailVerificationRepository = {
    createQueryBuilder: jest.fn(() => verificationQuery),
  }
  const passwordResetRepository = {
    createQueryBuilder: jest.fn(() => passwordResetQuery),
  }
  const suppressionRepository = {
    existsBy: jest.fn().mockResolvedValue(false),
  }
  const authService = {
    validateEmail: jest.fn().mockResolvedValue(undefined),
    sendVerificationLink: jest.fn().mockResolvedValue('sent'),
  }
  const dataSource = {
    query: jest.fn((sql: string) =>
      sql.startsWith('SELECT attempts')
        ? [{ attempts: 1 }]
        : sql.startsWith('SELECT (EXISTS')
          ? [{ has_activity: 0 }]
          : { affectedRows: 1 },
    ),
  }
  const service = new EmailCorrectionService(
    userRepository as any,
    emailHistoryRepository as any,
    suppressionRepository as any,
    emailVerificationRepository as any,
    passwordResetRepository as any,
    authService as any,
    dataSource as any,
  )
  jest.spyOn((service as any).logger, 'error').mockImplementation()
  return {
    service,
    user,
    userQuery,
    userRepository,
    emailHistoryRepository,
    emailVerificationRepository,
    passwordResetRepository,
    authService,
    dataSource,
  }
}

describe('EmailCorrectionService with MySQL persistence', () => {
  it('loads hidden account fields and only changes an unverified current address', async () => {
    const ctx = build()
    await expect(
      ctx.service.correctEmail(
        { user: { _id: USER_ID } },
        { newEmail: 'Bob@Example.com', currentPassword: PASSWORD },
      ),
    ).resolves.toMatchObject({
      email: 'bob@example.com',
      sent: true,
    })

    expect(ctx.userQuery.addSelect).toHaveBeenCalledWith([
      'user.password',
      'user.emailVerificationWaivedAt',
    ])
    expect(ctx.userQuery.andWhere).toHaveBeenCalledWith(
      'emailVerifiedAt IS NULL',
    )
    expect(ctx.userQuery.andWhere).toHaveBeenCalledWith(
      'emailVerificationWaivedAt IS NULL',
    )
    expect(ctx.emailHistoryRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        user: USER_ID,
        oldEmail: 'bob@gmail.con',
        newEmail: 'bob@example.com',
      }),
    )
    expect(ctx.authService.sendVerificationLink).toHaveBeenCalled()
  })

  it('uses the database counter with an atomic rolling 24-hour upsert', async () => {
    const { service, dataSource } = build()
    await expect((service as any).countAttempt(USER_ID)).resolves.toBe(1)

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('ON DUPLICATE KEY UPDATE'),
      [USER_ID, 24 * 60 * 60 * 1000 * 1000, 24 * 60 * 60 * 1000 * 1000],
    )
    expect(dataSource.query.mock.calls[1][0]).toContain(
      'SELECT attempts FROM email_correction_attempts',
    )
  })

  it('rejects an incorrect password without changing the address', async () => {
    const ctx = build()
    await expect(
      ctx.service.correctEmail(
        { user: { _id: USER_ID } },
        { newEmail: 'bob@example.com', currentPassword: 'wrong-password' },
      ),
    ).rejects.toBeInstanceOf(HttpException)

    expect(ctx.emailHistoryRepository.save).not.toHaveBeenCalled()
    expect(ctx.authService.sendVerificationLink).not.toHaveBeenCalled()
  })
})
