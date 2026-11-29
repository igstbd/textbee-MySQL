import { getMetadataArgsStorage } from 'typeorm'
import { UserEntity } from './user.entity'

const column = (propertyName: string) =>
  getMetadataArgsStorage().columns.find(
    (entry) =>
      entry.target === UserEntity && entry.propertyName === propertyName,
  )

describe('User entity selection', () => {
  it('never selects the password hash by default', () => {
    expect(column('password')?.options.select).toBe(false)
  })

  it.each(['email', 'name', 'role', 'emailVerifiedAt'])(
    'still returns %s by default',
    (field) => {
      expect(column(field)?.options.select).not.toBe(false)
    },
  )

  it.each(['emailVerificationWaivedAt', 'emailVerificationWaivedReason'])(
    'never selects %s by default',
    (field) => {
      expect(column(field)?.options.select).toBe(false)
    },
  )
})
