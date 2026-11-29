import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common'
import { GatewayService } from '../gateway.service'
import { isDatabaseId } from '../../database/id'

@Injectable()
export class CanModifyDevice implements CanActivate {
  constructor(private gatewayService: GatewayService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest()

    const deviceId = request.params.id
    // Users are stored with a Mongo-style `_id` property; `id` is only kept as
    // a fallback in case the user object is ever shaped differently.
    const userId = request.user?._id ?? request.user?.id

    const isValidId = isDatabaseId(deviceId)
    if (!isValidId) {
      throw new HttpException(
        { error: 'Invalid device id' },
        HttpStatus.BAD_REQUEST,
      )
    }

    // Without a user id the scoped lookup would degrade to an unscoped one
    if (!userId) {
      throw new HttpException({ error: 'Unauthorized' }, HttpStatus.UNAUTHORIZED)
    }

    const device = await this.gatewayService.getDeviceById(deviceId, userId)

    if (!device) {
      throw new HttpException(
        { error: 'Device not found' },
        HttpStatus.NOT_FOUND,
      )
    }

    return true
  }
}
