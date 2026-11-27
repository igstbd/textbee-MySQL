import * as firebaseAdmin from 'firebase-admin'
import * as jobMonitor from '../../common/job-monitor'
import {
  BATCH_RETRY_DELAY_MS,
  FCM_BATCH_SIZE,
  HeartbeatCheckTask,
  isPermanentFcmTokenError,
  PUSH_SPREAD_MS,
  RUN_BUDGET_MS,
  STALE_AFTER_MS,
  staleAfterMs,
} from './heartbeat-check.task'
import { setPlatformValues } from '../app-settings'

jest.mock('firebase-admin', () => {
  const sendEach = jest.fn()
  return { messaging: () => ({ sendEach }), __sendEach: sendEach }
})

const sendEach: jest.Mock = (firebaseAdmin as any).__sendEach
const id = (n: number) => n.toString(16).padStart(24, '0')

function devices(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    _id: id(i + 1),
    user: id(i + 1000),
    fcmToken: `token-${i}`,
    heartbeatEnabled: true,
    enabled: true,
    lastHeartbeat: null,
    appVersionCode: 21,
    configOverrides: {},
  }))
}

function okResponse(count: number) {
  return {
    successCount: count,
    failureCount: 0,
    responses: Array.from({ length: count }, () => ({ success: true })),
  }
}

describe('HeartbeatCheckTask TypeORM persistence', () => {
  let task: HeartbeatCheckTask
  let sleep: jest.Mock
  let pingSpy: jest.SpyInstance
  let nowSpy: jest.SpyInstance
  let clock: number
  let candidates: any[]
  let invalidUsers: string[]
  const deviceRepository = {
    createQueryBuilder: jest.fn(),
    update: jest.fn(),
  }
  const userRepository = { find: jest.fn() }

  beforeEach(() => {
    jest.clearAllMocks()
    candidates = []
    invalidUsers = []
    deviceRepository.update.mockResolvedValue({ affected: 1 })
    deviceRepository.createQueryBuilder.mockImplementation(() => {
      let ids: string[] | undefined
      const builder: any = {
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn((_condition, parameters) => {
          if (parameters?.ids) ids = parameters.ids
          return builder
        }),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn(async () =>
          candidates.filter((device) => !ids || ids.includes(device._id)),
        ),
      }
      return builder
    })
    userRepository.find.mockImplementation(async () =>
      candidates
        .map((device) => ({ _id: device.user }))
        .filter((user) => !invalidUsers.includes(user._id)),
    )
    task = new HeartbeatCheckTask(deviceRepository as any, userRepository as any)
    clock = 1_700_000_000_000
    nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => clock)
    sleep = jest.fn().mockImplementation(async (ms: number) => {
      clock += ms
    })
    ;(task as any).sleep = sleep
    pingSpy = jest.spyOn(jobMonitor, 'pingJob').mockImplementation(() => undefined)
  })

  afterEach(() => {
    pingSpy.mockRestore()
    nowSpy.mockRestore()
  })

  it('does not send when no stale candidates are returned', async () => {
    await task.checkAndTriggerStaleHeartbeats()
    expect(sendEach).not.toHaveBeenCalled()
    expect(pingSpy).toHaveBeenCalledWith(jobMonitor.MonitoredJob.heartbeatCheck)
  })

  it('rechecks candidates by id and spreads push batches over the window', async () => {
    candidates = devices(FCM_BATCH_SIZE * 3)
    sendEach.mockImplementation(async (messages) => okResponse(messages.length))

    const summary = await task.run()

    expect(sendEach).toHaveBeenCalledTimes(3)
    expect(sleep).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledWith(Math.floor(PUSH_SPREAD_MS / 3))
    expect(deviceRepository.createQueryBuilder).toHaveBeenCalledTimes(4)
    expect(summary.devices).toBe(FCM_BATCH_SIZE * 3)
    expect(summary.batchesSucceeded).toBe(3)
  })

  it('invalidates permanent push tokens through the device repository', async () => {
    candidates = devices(1)
    sendEach.mockResolvedValue({
      successCount: 0,
      failureCount: 1,
      responses: [
        {
          success: false,
          error: {
            code: 'messaging/registration-token-not-registered',
            message: 'not registered',
          },
        },
      ],
    })

    const summary = await task.run()

    expect(summary.invalidated).toBe(1)
    expect(deviceRepository.update).toHaveBeenCalledWith(
      candidates[0]._id,
      expect.objectContaining({
        fcmTokenInvalidatedAt: expect.any(Date),
        fcmTokenInvalidReason: expect.stringContaining(
          'registration-token-not-registered',
        ),
      }),
    )
  })

  it('retains existing heartbeat timeout and retry rules', () => {
    expect(STALE_AFTER_MS).toBe(30 * 60 * 1000)
    expect(BATCH_RETRY_DELAY_MS).toBe(5000)
    expect(RUN_BUDGET_MS).toBe(50 * 60 * 1000)
    expect(
      isPermanentFcmTokenError({ code: 'messaging/unregistered' }),
    ).toBe(true)
    setPlatformValues({ periodicJobMinutes: 45 })
    expect(
      staleAfterMs({
        _id: id(1),
        appVersionCode: 22,
        configOverrides: {},
      }),
    ).toBe(60 * 60 * 1000)
  })
})
