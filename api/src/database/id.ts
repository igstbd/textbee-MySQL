import { randomBytes } from 'crypto'

// Same 12-byte shape as the ids this service has always issued: a 4-byte
// seconds timestamp, 5 random bytes, then a counter. Keeping the timestamp
// prefix means ids remain sortable by creation time and databaseIdTimestamp
// keeps working for rows created from now on.
let counter = randomBytes(3).readUIntBE(0, 3)

export const createDatabaseId = (): string => {
  const bytes = Buffer.alloc(12)
  bytes.writeUInt32BE(Math.floor(Date.now() / 1000) >>> 0, 0)
  randomBytes(5).copy(bytes, 4)
  counter = (counter + 1) & 0xffffff
  bytes.writeUIntBE(counter, 9, 3)
  return bytes.toString('hex')
}

export const isDatabaseId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)

export const databaseIdTimestamp = (value: string): Date | undefined => {
  if (!isDatabaseId(value)) return undefined
  const seconds = Number.parseInt(value.slice(0, 8), 16)
  return Number.isFinite(seconds) ? new Date(seconds * 1000) : undefined
}
