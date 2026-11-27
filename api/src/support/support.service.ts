import {
  Injectable,
  ConflictException,
  NotFoundException,
  HttpException,
  HttpStatus,
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { randomBytes } from 'crypto'
import { Repository } from 'typeorm'
import { SupportMessageEntity } from '../database/entities/support.entity'
import { UserEntity } from '../database/entities/user.entity'
import {
  CreateSupportMessageDto,
  SupportCategory,
} from './dto/create-support-message.dto'
import { MailService } from '../mail/mail.service'
import { firstName } from '../mail/first-name'

@Injectable()
export class SupportService {
  constructor(
    @InjectRepository(SupportMessageEntity)
    private readonly supportMessageRepository: Repository<SupportMessageEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    private readonly mailService: MailService,
  ) {}

  async createSupportMessage(
    createSupportMessageDto: CreateSupportMessageDto,
  ): Promise<{ message: string }> {
    const sanitizedDto = { ...createSupportMessageDto }
    delete sanitizedDto.turnstileToken
    if (sanitizedDto.user) {
      sanitizedDto.user = String(sanitizedDto.user).toLowerCase()
    }
    try {
      // Check rate limit: max 3 requests per 24 hours.
      // Keyed on the authenticated user, not the self-reported email.
      const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)
      const recentRequestsCount = await this.supportMessageRepository
        .createQueryBuilder('support')
        .where('support.user = :user', { user: sanitizedDto.user })
        .andWhere('support.createdAt >= :cutoff', {
          cutoff: twentyFourHoursAgo,
        })
        .getCount()

      if (recentRequestsCount >= 3) {
        throw new HttpException(
          'Too many support requests. Please try again later.',
          HttpStatus.TOO_MANY_REQUESTS,
        )
      }

      // Create and save the support message
      const savedMessage = await this.supportMessageRepository.save({
        ...sanitizedDto,
        id: randomBytes(12).toString('hex'),
      })

      // Determine if the user is registered
      let user = null
      if (
        sanitizedDto.user &&
        /^[0-9a-f]{24}$/i.test(String(sanitizedDto.user))
      ) {
        user = await this.userRepository.findOneBy({
          _id: String(sanitizedDto.user),
        })
      }

      // Send confirmation email to user
      await this.mailService.sendEmailFromTemplate(
        {
          from: 'support@textbee.dev',
          to: createSupportMessageDto.email,
          cc: process.env.ADMIN_EMAIL,
          subject: `Support Request Submitted: ${createSupportMessageDto.category}-${savedMessage.id}`,
          template: 'customer-support-confirmation',
          context: {
            name: firstName(createSupportMessageDto.name),
            email: sanitizedDto.email,
            phone: sanitizedDto.phone || 'Not provided',
            category: sanitizedDto.category,
            message: sanitizedDto.message,
            appLogoUrl:
              process.env.APP_LOGO_URL || 'https://textbee.dev/logo.png',
            currentYear: new Date().getFullYear(),
          },
        },
        {
          userId: user?._id,
          category: 'support',
          meta: { supportMessageId: savedMessage.id },
        },
      )

      return { message: 'Support request submitted successfully' }
    } catch (error) {
      console.error('Error creating support message:', error)
      throw error
    }
  }

  // Method for account deletion requests
  async requestAccountDeletion(
    createSupportMessageDto: CreateSupportMessageDto,
  ): Promise<{ message: string }> {
    const sanitizedDto = { ...createSupportMessageDto }
    delete sanitizedDto.turnstileToken
    try {
      // Check if user exists
      if (
        !sanitizedDto.user ||
        !/^[0-9a-f]{24}$/i.test(String(sanitizedDto.user))
      ) {
        throw new NotFoundException('User not found')
      }

      const userId = String(sanitizedDto.user).toLowerCase()
      const user = await this.userRepository.findOneBy({ _id: userId })

      if (!user) {
        throw new NotFoundException('User not found')
      }

      // Check if user has already requested deletion
      const existingRequest = await this.supportMessageRepository.findOneBy({
        user: userId,
        category: SupportCategory.ACCOUNT_DELETION,
      })

      if (existingRequest) {
        throw new ConflictException(
          'Account deletion has already been requested',
        )
      }

      // Create and save the support message
      const savedMessage = await this.supportMessageRepository.save({
        ...sanitizedDto,
        id: randomBytes(12).toString('hex'),
      })

      // Update user's account deletion requested timestamp
      await this.userRepository.update(
        { _id: userId },
        {
          accountDeletionRequestedAt: new Date(),
          accountDeletionReason: sanitizedDto.message || null,
        },
      )

      // Send confirmation email
      await this.mailService.sendEmailFromTemplate(
        {
          from: 'support@textbee.dev',
          to: user.email,
          cc: process.env.ADMIN_EMAIL,
          subject: `Account Deletion Request: ${savedMessage.id}`,
          template: 'account-deletion-request',
          context: {
            name: firstName(user.name),
            email: user.email,
            message: sanitizedDto.message || 'No reason provided',
            appLogoUrl:
              process.env.APP_LOGO_URL || 'https://textbee.dev/logo.png',
            currentYear: new Date().getFullYear(),
          },
        },
        {
          userId: user._id,
          category: 'support',
          meta: { supportMessageId: savedMessage.id },
        },
      )

      return { message: 'Account deletion request submitted successfully' }
    } catch (error) {
      console.error('Error requesting account deletion:', error)
      throw error
    }
  }
}
