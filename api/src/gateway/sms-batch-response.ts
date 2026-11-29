// The stored fields the API exposes for a batch. Request details stay private.
const PRIVATE_FIELDS = new Set(['source', 'client', 'clientVersion', 'apiKey'])
const RESPONSE_FIELDS = new Set([
  '_id',
  'user',
  'device',
  'message',
  'encrypted',
  'encryptedMessage',
  'recipientCount',
  'recipientPreview',
  'successCount',
  'failureCount',
  'pendingCount',
  'dispatchedCount',
  'sentCount',
  'deliveredCount',
  'unknownCount',
  'status',
  'error',
  'completedAt',
  'statusCheckedAt',
  'metadata',
  'createdAt',
  'updatedAt',
  '__v',
])

export function presentSmsBatch(batch: any): Record<string, unknown> {
  const source = typeof batch?.toJSON === 'function' ? batch.toJSON() : batch
  return Object.fromEntries(
    Object.entries(source ?? {}).filter(
      ([key]) => RESPONSE_FIELDS.has(key) && !PRIVATE_FIELDS.has(key),
    ),
  )
}
