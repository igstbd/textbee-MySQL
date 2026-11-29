import { createDatabaseId } from '../database/id'
import { presentSmsBatch } from './sms-batch-response'

// Every stored field the API defines, as a database row holds them
const stored = {
  _id: createDatabaseId(),
  user: createDatabaseId(),
  device: createDatabaseId(),
  message: 'Your code is 1234',
  encrypted: false,
  encryptedMessage: 'abc',
  recipientCount: 2,
  recipientPreview: '+15555550100, +15555550101',
  successCount: 1,
  failureCount: 1,
  pendingCount: 0,
  dispatchedCount: 2,
  sentCount: 1,
  deliveredCount: 1,
  unknownCount: 0,
  status: 'completed',
  error: 'one failed',
  completedAt: new Date('2026-11-01T10:05:00Z'),
  statusCheckedAt: new Date('2026-11-01T10:06:00Z'),
  metadata: { source: 'api', nested: { a: 1 } },
  createdAt: new Date('2026-11-01T10:00:00Z'),
  updatedAt: new Date('2026-11-01T10:06:00Z'),
  __v: 0,
}

describe('presentSmsBatch', () => {
  it('leaves the JSON of a row with only defined fields byte-identical', () => {
    expect(JSON.stringify(presentSmsBatch({ ...stored }))).toBe(
      JSON.stringify(stored),
    )
  })

  it('keeps every stored field', () => {
    const output = presentSmsBatch({ ...stored })
    for (const key of Object.keys(stored)) {
      expect(output).toHaveProperty(key)
    }
  })

  it('drops the request details even when a read loads them', () => {
    const output = presentSmsBatch({
      ...stored,
      source: 'sdk-js',
      client: 'textbee-js',
      clientVersion: '0.6.1',
      apiKey: createDatabaseId(),
    })
    for (const key of ['source', 'client', 'clientVersion', 'apiKey']) {
      expect(output).not.toHaveProperty(key)
    }
    expect(output.message).toBe(stored.message)
  })

  it('drops a stored field the API does not define', () => {
    const output = JSON.parse(
      JSON.stringify(presentSmsBatch({ ...stored, internalNote: { value: 1 } })),
    )
    expect(output).not.toHaveProperty('internalNote')
    expect(output.message).toBe(stored.message)
  })

  it('accepts a plain object', () => {
    expect(
      presentSmsBatch({ _id: 'a', status: 'sent', internalNote: 1 }),
    ).toEqual({
      _id: 'a',
      status: 'sent',
    })
  })

  it('accepts a document with toJSON', () => {
    expect(
      presentSmsBatch({
        toJSON: () => ({ _id: 'a', status: 'sent', source: 'api' }),
      } as any),
    ).toEqual({ _id: 'a', status: 'sent' })
  })
})
