import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common'
import { AuthService } from '../auth.service'

@Injectable()
export class CanModifyApiKey implements CanActivate {
  constructor(private authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest()

    const apiKeyId = request.params.id
    // Users are stored with a Mongo-style `_id` property; `id` is only kept as
    // a fallback in case the user object is ever shaped differently.
    const userId = request.user?._id ?? request.user?.id

    const isValidId =
      typeof apiKeyId === 'string' && /^[a-f\d]{24}$/i.test(apiKeyId)
    if (!isValidId) {
      throw new HttpException({ error: 'Invalid id' }, HttpStatus.BAD_REQUEST)
    }

    if (!userId) {
      throw new HttpException(
        { error: 'Unauthorized' },
        HttpStatus.UNAUTHORIZED,
      )
    }

    const apiKey = await this.authService.findApiKeyById(apiKeyId)

    if (!apiKey || apiKey.user?.toString() !== userId.toString()) {
      throw new HttpException(
        { error: 'API key not found' },
        HttpStatus.NOT_FOUND,
      )
    }

    return true
  }
}
