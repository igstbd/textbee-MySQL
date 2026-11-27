import { DeviceEntity, SmsBatchEntity, SmsEntity } from './gateway.entity'

describe('gateway entity JSON serialization', () => {
  it('omits device credentials and server-only state', () => {
    const device = Object.assign(new DeviceEntity(), {
      _id: '0123456789abcdef01234567',
      user: '1123456789abcdef01234567',
      enabled: true,
      fcmToken: 'secret-token',
      apiKey: 'secret-key',
      configOverrides: { secret: true },
      appVersionHistory: [{ versionCode: 1 }],
      brand: 'Example',
    })

    expect(JSON.parse(JSON.stringify(device))).toEqual(
      expect.objectContaining({
        _id: device._id,
        user: device.user,
        enabled: true,
        brand: 'Example',
      }),
    )
    expect(JSON.stringify(device)).not.toContain('secret-token')
    expect(JSON.stringify(device)).not.toContain('secret-key')
    expect(JSON.stringify(device)).not.toContain('configOverrides')
  })

  it('keeps message metadata server-only', () => {
    const sms = Object.assign(new SmsEntity(), {
      _id: '0123456789abcdef01234567',
      status: 'pending',
      metadata: { claimableAt: new Date().toISOString() },
    })

    expect(JSON.stringify(sms)).not.toContain('claimableAt')
  })

  it('omits private batch provenance while retaining public batch fields', () => {
    const batch = Object.assign(new SmsBatchEntity(), {
      _id: '0123456789abcdef01234567',
      status: 'processing',
      source: 'private-source',
      client: 'private-client',
      clientVersion: 'private-version',
      apiKey: 'private-key',
    })

    const serialized = JSON.stringify(batch)
    expect(serialized).toContain('"status":"processing"')
    expect(serialized).not.toContain('private-')
  })
})
