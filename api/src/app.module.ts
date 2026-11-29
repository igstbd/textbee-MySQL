import {
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common'
import { GatewayModule } from './gateway/gateway.module'
import { AuthModule } from './auth/auth.module'
import { UsersModule } from './users/users.module'
import { ThrottlerModule } from '@nestjs/throttler'
import { APP_GUARD } from '@nestjs/core/constants'
import { WebhookModule } from './webhook/webhook.module'
import {
  IP_THROTTLE_LIMIT,
  IP_THROTTLE_TTL_MS,
  ThrottlerByIpGuard,
} from './auth/guards/throttle-by-ip.guard'
import { Injectable, NestMiddleware } from '@nestjs/common'
import { Request, Response, NextFunction } from 'express'
import { ScheduleModule } from '@nestjs/schedule'
import { BillingModule } from './billing/billing.module'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { SupportModule } from './support/support.module'
import { AnalyticsModule } from './analytics/analytics.module'
import { NotificationsModule } from './notifications/notifications.module'
import { EventEmitterModule } from '@nestjs/event-emitter'
import { HealthModule } from './health/health.module'
import { AdminModule } from './admin/admin.module'
import { TypeOrmModule } from '@nestjs/typeorm'
import { BackgroundQueueModule } from './database/background-queue.module'
import { UtcTimestampSubscriber } from './database/utc-timestamp.subscriber'

@Injectable()
export class LoggerMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    if (next) {
      next()
    }
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const url = configService.get<string>('MYSQL_URL')
        return {
          type: 'mysql' as const,
          ...(url && { url }),
          autoLoadEntities: true,
          synchronize: false,
          charset: 'utf8mb4',
          timezone: 'Z',
          // TypeORM 1.x throws when a where condition contains null/undefined.
          // Restore the pre-1.x behaviour: null becomes `IS NULL` and undefined
          // filters are skipped, so optional filters keep working.
          invalidWhereValuesBehavior: {
            null: 'sql-null',
            undefined: 'ignore',
          },
          subscribers: [UtcTimestampSubscriber],
          retryAttempts: 5,
          retryDelay: 3000,
          manualInitialization: !url,
          migrations: [__dirname + '/database/migrations/*{.js,.ts}'],
          migrationsRun: false,
        }
      },
    }),
    BackgroundQueueModule,
    EventEmitterModule.forRoot(),
    ThrottlerModule.forRoot([
      {
        ttl: IP_THROTTLE_TTL_MS,
        limit: IP_THROTTLE_LIMIT,
      },
    ]),
    ScheduleModule.forRoot(),
    AuthModule,
    UsersModule,
    GatewayModule,
    WebhookModule,
    BillingModule,
    SupportModule,
    AnalyticsModule,
    NotificationsModule,
    HealthModule,
    AdminModule,
  ],
  controllers: [],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerByIpGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(LoggerMiddleware)
      .forRoutes({ path: '*', method: RequestMethod.ALL })
  }
}
