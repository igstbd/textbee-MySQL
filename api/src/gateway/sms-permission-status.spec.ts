import { loadSmsPermissionStatus } from './sms-permission-status'

const USER_ID = '000000000000000000000001'
const DEVICE_ID = '000000000000000000000002'
const OTHER_DEVICE_ID = '000000000000000000000003'
const NOW = new Date('2026-09-27T12:00:00.000Z')
const FAILED_AT = new Date('2026-09-27T09:30:00.000Z')

function repositories(lastSent: any, device: any = null, reporting: any[] = []) {
  const smsRepository = { findOne: jest.fn().mockResolvedValue(lastSent) }
  const query = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(reporting),
  }
  const deviceRepository = {
    findOne: jest.fn().mockResolvedValue(device),
    createQueryBuilder: jest.fn(() => query),
  }
  return { smsRepository, deviceRepository, query }
}

describe('loadSmsPermissionStatus', () => {
  it('reports a blocked account with its device', async () => {
    const repositoriesMock = repositories(
      {
        status: 'failed',
        errorCode: 'PERMISSION_DENIED',
        failedAt: FAILED_AT,
        device: DEVICE_ID,
      },
      { brand: 'samsung', model: 'SM-A166U', appStateInfo: {} },
    )

    const status = await loadSmsPermissionStatus(
      repositoriesMock.smsRepository as any,
      repositoriesMock.deviceRepository as any,
      USER_ID,
      NOW,
    )

    expect(repositoriesMock.smsRepository.findOne).toHaveBeenCalledWith({
      where: { user: USER_ID, type: 'SENT' },
      order: { createdAt: 'DESC', _id: 'DESC' },
    })
    expect(status).toEqual({
      needsSmsPermission: true,
      hoursSinceFailure: 2,
      deviceId: DEVICE_ID,
      deviceName: 'samsung SM-A166U',
      failedAt: FAILED_AT,
      source: 'failure',
    })
  })

  it('returns nulls once a later message worked', async () => {
    const repositoriesMock = repositories({ status: 'sent', device: DEVICE_ID })

    const status = await loadSmsPermissionStatus(
      repositoriesMock.smsRepository as any,
      repositoriesMock.deviceRepository as any,
      USER_ID,
      NOW,
    )

    expect(repositoriesMock.deviceRepository.findOne).not.toHaveBeenCalled()
    expect(status).toEqual({
      needsSmsPermission: false,
      hoursSinceFailure: null,
      deviceId: null,
      deviceName: null,
      failedAt: null,
      source: null,
    })
  })

  it('uses the latest recent heartbeat report when requested', async () => {
    const repositoriesMock = repositories(
      { status: 'sent', device: DEVICE_ID },
      null,
      [
        {
          _id: DEVICE_ID,
          brand: 'samsung',
          model: 'SM-A166U',
          appStateInfo: { hasSendSmsPermission: false },
          lastHeartbeat: new Date('2026-09-26T11:00:00.000Z'),
        },
        {
          _id: OTHER_DEVICE_ID,
          name: 'Office phone',
          appStateInfo: { hasSendSmsPermission: false },
          lastHeartbeat: new Date('2026-09-27T11:00:00.000Z'),
        },
      ],
    )

    const status = await loadSmsPermissionStatus(
      repositoriesMock.smsRepository as any,
      repositoriesMock.deviceRepository as any,
      USER_ID,
      NOW,
      { includeHeartbeat: true },
    )

    expect(repositoriesMock.query.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('appStateInfo'),
    )
    expect(status).toEqual({
      needsSmsPermission: true,
      hoursSinceFailure: null,
      deviceId: OTHER_DEVICE_ID,
      deviceName: 'Office phone',
      failedAt: null,
      source: 'heartbeat',
    })
  })

  it('ignores a report older than a successful send from that phone', async () => {
    const repositoriesMock = repositories(
      {
        status: 'sent',
        device: DEVICE_ID,
        createdAt: new Date('2026-09-27T11:20:00.000Z'),
      },
      null,
      [
        {
          _id: DEVICE_ID,
          appStateInfo: {
            hasSendSmsPermission: false,
            lastUpdated: new Date('2026-09-27T11:00:00.000Z'),
          },
          lastHeartbeat: new Date('2026-09-27T11:00:00.000Z'),
        },
      ],
    )

    const status = await loadSmsPermissionStatus(
      repositoriesMock.smsRepository as any,
      repositoriesMock.deviceRepository as any,
      USER_ID,
      NOW,
      { includeHeartbeat: true },
    )

    expect(status.needsSmsPermission).toBe(false)
    expect(status.source).toBeNull()
  })

  it('returns null for an account that has never sent a message', async () => {
    const repositoriesMock = repositories(null)

    const status = await loadSmsPermissionStatus(
      repositoriesMock.smsRepository as any,
      repositoriesMock.deviceRepository as any,
      USER_ID,
      NOW,
    )

    expect(status.needsSmsPermission).toBeNull()
  })
})
