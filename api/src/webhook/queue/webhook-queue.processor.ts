import { WebhookService } from '../webhook.service'
import { Injectable, Logger, OnModuleInit } from '@nestjs/common'
import {
  BackgroundJobHandlerContext,
  BackgroundQueueService,
} from '../../database/background-queue.service'

@Injectable()
export class WebhookQueueProcessor implements OnModuleInit {
  private readonly logger = new Logger(WebhookQueueProcessor.name)

  constructor(
    private readonly webhookService: WebhookService,
    private readonly queue: BackgroundQueueService,
  ) {}

  onModuleInit(): void {
    this.queue.registerHandler(
      'webhook-delivery',
      'deliver-webhook',
      async (payload, context: BackgroundJobHandlerContext) => {
        if (typeof payload.notificationId !== 'string') {
          throw new Error('Invalid webhook queue payload')
        }
        await this.handleWebhookDelivery({
          id: context.id,
          data: { notificationId: payload.notificationId },
        })
      },
      10,
    )
  }

  async handleWebhookDelivery(job: {
    id: string
    data: { notificationId: string }
  }) {
    // this.logger.debug(`Processing webhook delivery job ${job.id} for notification ${job.data.notificationId}`)

    try {
      await this.webhookService.attemptWebhookDelivery(job.data.notificationId)
    } catch (error) {
      this.logger.error(
        `Failed to process webhook delivery job ${job.id} for notification ${job.data.notificationId}`,
        error,
      )
      throw error
    }
  }
}
