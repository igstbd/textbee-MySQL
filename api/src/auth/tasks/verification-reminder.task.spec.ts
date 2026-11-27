import { VerificationReminderTask } from './verification-reminder.task'

describe('VerificationReminderTask', () => {
  const now = new Date('2026-09-27T12:00:00Z')
  let nextId = 1
  const account = () => ({
    _id: String(nextId++).padStart(24, '0'),
    email: 'a@example.com',
    createdAt: new Date('2026-09-25T12:00:00Z'),
  })

  const setup = (pages: any[][], history: any[] = []) => {
    const createQueryBuilder = jest.fn()
    for (const page of [...pages, []]) {
      const chain: any = {
        addOrderBy: jest.fn(() => chain),
        andWhere: jest.fn(() => chain),
        getMany: jest.fn().mockResolvedValue(page),
        orderBy: jest.fn(() => chain),
        select: jest.fn(() => chain),
        take: jest.fn(() => chain),
        where: jest.fn(() => chain),
      }
      createQueryBuilder.mockImplementationOnce(() => chain)
    }
    const userRepository: any = { createQueryBuilder }
    const sentEmailQuery: any = {
      addSelect: jest.fn(() => sentEmailQuery),
      andWhere: jest.fn(() => sentEmailQuery),
      getRawMany: jest.fn().mockResolvedValue(history),
      groupBy: jest.fn(() => sentEmailQuery),
      select: jest.fn(() => sentEmailQuery),
      where: jest.fn(() => sentEmailQuery),
    }
    const sentEmailRepository: any = {
      createQueryBuilder: jest.fn(() => sentEmailQuery),
    }
    const authService: any = {
      mintEmailVerificationLink: jest
        .fn()
        .mockResolvedValue('https://app.test/verify?c=1'),
    }
    const mailService: any = {
      sendTemplated: jest.fn().mockResolvedValue('sent'),
    }
    const lock = { release: jest.fn().mockResolvedValue(undefined) }
    const locks: any = { tryAcquire: jest.fn().mockResolvedValue(lock) }
    const task = new VerificationReminderTask(
      userRepository,
      sentEmailRepository,
      authService,
      mailService,
      locks,
    )
    return {
      task,
      userRepository,
      sentEmailRepository,
      authService,
      mailService,
      locks,
      lock,
    }
  }

  it('looks for unverified password accounts created 24 to 48 hours ago', async () => {
    const { task, userRepository } = setup([])

    await task.sendDue(now)

    const query = userRepository.createQueryBuilder.mock.results[0].value
    expect(query.where).toHaveBeenCalledWith(
      'user.createdAt >= :start AND user.createdAt < :end',
      {
        start: new Date('2026-09-25T12:00:00Z'),
        end: new Date('2026-09-26T12:00:00Z'),
      },
    )
    expect(query.andWhere).toHaveBeenCalledWith('user.googleId IS NULL')
    expect(query.andWhere).toHaveBeenCalledWith('user.emailVerifiedAt IS NULL')
    expect(query.andWhere).toHaveBeenCalledWith(
      'user.emailVerificationWaivedAt IS NULL',
    )
  })

  it('mints a 24 hour reminder link and sends V2', async () => {
    const a = account()
    const { task, authService, mailService } = setup([[a]])

    await expect(task.sendDue(now)).resolves.toBe(1)

    expect(authService.mintEmailVerificationLink).toHaveBeenCalledWith(
      a,
      a.email,
      {
        lifetimeMs: 24 * 3600 * 1000,
        source: 'reminder',
      },
    )
    expect(mailService.sendTemplated).toHaveBeenCalledWith({
      key: 'V2',
      userId: a._id,
      to: a.email,
      vars: {
        verificationUrl: 'https://app.test/verify?c=1',
        linkTtl: '24 hours',
      },
      redactVars: ['verificationUrl'],
    })
  })

  it('skips accounts already sent or skipped, and those with three failures', async () => {
    const [sent, skipped, failedThrice, failedTwice] = [
      account(),
      account(),
      account(),
      account(),
    ]
    const { task, mailService } = setup(
      [[sent, skipped, failedThrice, failedTwice]],
      [
        { user: sent._id, done: 1, failed: 0 },
        { user: skipped._id, done: 1, failed: 0 },
        { user: failedThrice._id, done: 0, failed: 3 },
        { user: failedTwice._id, done: 0, failed: 2 },
      ],
    )

    await task.sendDue(now)

    expect(mailService.sendTemplated).toHaveBeenCalledTimes(1)
    expect(mailService.sendTemplated.mock.calls[0][0].userId).toBe(
      failedTwice._id,
    )
  })

  it('pages past a full batch of finished accounts', async () => {
    const full = Array.from({ length: 500 }, account)
    const fresh = account()
    const { task, userRepository, mailService } = setup(
      [full, [fresh]],
      full.map((u) => ({ user: u._id, done: 1, failed: 0 })),
    )

    await task.sendDue(now)

    const nextQuery = userRepository.createQueryBuilder.mock.results[1].value
    expect(nextQuery.andWhere).toHaveBeenCalledWith(
      '(user.createdAt > :lastCreated OR (user.createdAt = :lastCreated AND user._id > :lastId))',
      { lastCreated: full[499].createdAt, lastId: full[499]._id },
    )
    expect(mailService.sendTemplated).toHaveBeenCalledTimes(1)
    expect(mailService.sendTemplated.mock.calls[0][0].userId).toBe(fresh._id)
  })

  describe('run lock', () => {
    const withLock = (result: 'acquired' | 'busy' | Error) => {
      const ctx = setup([[account()]])
      if (result === 'busy') ctx.locks.tryAcquire.mockResolvedValue(null)
      if (result instanceof Error)
        ctx.locks.tryAcquire.mockRejectedValue(result)
      jest
        .spyOn((ctx.task as any).logger, 'log')
        .mockImplementation(() => undefined)
      jest
        .spyOn((ctx.task as any).logger, 'error')
        .mockImplementation(() => undefined)
      return ctx
    }

    it('takes the MySQL advisory lock, runs, and releases it', async () => {
      const { task, locks, lock, mailService } = withLock('acquired')

      await task.run()

      expect(locks.tryAcquire).toHaveBeenCalledWith(
        'textbee:verification-reminder',
      )
      expect(mailService.sendTemplated).toHaveBeenCalledTimes(1)
      expect(lock.release).toHaveBeenCalledTimes(1)
    })

    it('skips the run when another process holds the lock', async () => {
      const { task, lock, mailService } = withLock('busy')

      await task.run()

      expect(mailService.sendTemplated).not.toHaveBeenCalled()
      expect(lock.release).not.toHaveBeenCalled()
    })

    it('skips the run when MySQL cannot acquire the lock', async () => {
      const { task, mailService } = withLock(new Error('down'))

      await task.run()

      expect(mailService.sendTemplated).not.toHaveBeenCalled()
    })

    it('releases the lock when the run fails', async () => {
      const { task, lock, authService } = withLock('acquired')
      authService.mintEmailVerificationLink.mockRejectedValue(
        new Error('db down'),
      )

      await task.run()

      expect(lock.release).toHaveBeenCalledTimes(1)
    })
  })
})
