import { randomBytes } from 'crypto'

export const createDatabaseId = (): string => randomBytes(12).toString('hex')

export const isDatabaseId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)

export const databaseIdTimestamp = (value: string): Date | undefined => {
  if (!isDatabaseId(value)) return undefined
  const seconds = Number.parseInt(value.slice(0, 8), 16)
  return Number.isFinite(seconds) ? new Date(seconds * 1000) : undefined
}
