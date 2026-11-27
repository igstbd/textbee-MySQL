import { Injectable, Logger } from '@nestjs/common'
import { BackgroundQueueService } from '../../database/background-queue.service'

@Injectable()
export class WebhookQueueService {
  private readonly logger = new Logger(WebhookQueueService.name)

  constructor(private readonly queue: BackgroundQueueService) {}

  async addWebhookDeliveryJob(notificationId: string) {
    // this.logger.debug(`Adding webhook delivery job for notification ${notificationId}`)

    await this.queue.enqueue('webhook-delivery', 'deliver-webhook', {
      notificationId,
    })
  }
}
