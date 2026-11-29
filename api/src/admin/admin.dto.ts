import { ApiProperty } from '@nestjs/swagger'
import { PartialType } from '@nestjs/mapped-types'

export class CreatePlanDTO {
  @ApiProperty({ type: String, example: 'pro' })
  name: string

  @ApiProperty({ type: Number, example: 100 })
  dailyLimit: number

  @ApiProperty({ type: Number, example: 3000 })
  monthlyLimit: number

  @ApiProperty({ type: Number, example: 100 })
  bulkSendLimit: number

  @ApiProperty({ type: Number, required: false, example: 1 })
  deviceLimit?: number

  @ApiProperty({ type: Number, required: false, nullable: true, example: 5 })
  webhookLimit?: number | null

  @ApiProperty({ type: Number, example: 900 })
  monthlyPrice: number

  @ApiProperty({ type: Number, required: false, nullable: true, example: 9000 })
  yearlyPrice?: number | null

  @ApiProperty({ type: String, required: false, nullable: true })
  polarProductId?: string | null

  @ApiProperty({ type: String, required: false, nullable: true })
  polarMonthlyProductId?: string | null

  @ApiProperty({ type: String, required: false, nullable: true })
  polarYearlyProductId?: string | null

  @ApiProperty({ type: Boolean, required: false, default: true })
  isActive?: boolean
}

export class UpdatePlanDTO extends PartialType(CreatePlanDTO) {}

export class SetUserPlanDTO {
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Plan id to activate for the user, or null to deactivate the current paid plan.',
  })
  planId: string | null
}

export class CreateUserDTO {
  @ApiProperty({ type: String, example: 'Karim Rahman' })
  name: string

  @ApiProperty({ type: String, example: 'karim@example.com' })
  email: string

  @ApiProperty({
    type: String,
    example: 'secret123',
    description: 'Between 6 and 128 characters.',
  })
  password: string

  @ApiProperty({ type: String, required: false, nullable: true })
  phone?: string | null

  @ApiProperty({
    enum: ['ADMIN', 'REGULAR'],
    required: false,
    default: 'REGULAR',
  })
  role?: 'ADMIN' | 'REGULAR'

  @ApiProperty({
    type: Boolean,
    required: false,
    default: true,
    description:
      'Marks the email as verified so the account can sign in immediately.',
  })
  emailVerified?: boolean

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Plan to activate for the new account right away.',
  })
  planId?: string | null
}

export class CreateUserApiKeyDTO {
  @ApiProperty({
    type: String,
    required: false,
    description: 'Label for the key. Defaults to "API Key".',
  })
  name?: string
}
