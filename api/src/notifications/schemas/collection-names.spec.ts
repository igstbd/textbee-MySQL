import { getMetadataArgsStorage } from 'typeorm'
import {
  DashboardNotificationEntity,
  NotificationSettingsEntity,
  NotificationStateEntity,
} from '../../database/entities/notification.entity'

const TABLES = [
  [DashboardNotificationEntity, 'dashboard_notifications'],
  [NotificationStateEntity, 'dashboard_notification_states'],
  [NotificationSettingsEntity, 'dashboard_notification_settings'],
] as const

describe('notification MySQL table names', () => {
  it.each(TABLES.map(([entity, table]) => [entity.name, table, entity]))(
    '%s is stored in %s',
    (_name, table, entity) => {
      const metadata = getMetadataArgsStorage().tables.find(
        (entry) => entry.target === entity,
      )
      expect(metadata?.name).toBe(table)
    },
  )
})
