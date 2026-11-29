import {
  EntitySubscriberInterface,
  EventSubscriber,
  InsertEvent,
  UpdateEvent,
} from 'typeorm'

// MySQL fills DATETIME defaults such as CURRENT_TIMESTAMP in the database
// server's session time zone, while this connection reads and writes dates as
// UTC. On a host whose MySQL runs in a US time zone that makes rows created a
// moment ago appear hours old. Writing created_at/updated_at from Node keeps
// every row in UTC no matter how the database server's clock is configured.
@EventSubscriber()
export class UtcTimestampSubscriber implements EntitySubscriberInterface {
  beforeInsert(event: InsertEvent<any>): void {
    if (!event.entity) return

    const now = new Date()
    const createdAt = event.metadata.createDateColumn
    const updatedAt = event.metadata.updateDateColumn

    if (createdAt && event.entity[createdAt.propertyName] == null) {
      event.entity[createdAt.propertyName] = now
    }
    if (updatedAt && event.entity[updatedAt.propertyName] == null) {
      event.entity[updatedAt.propertyName] = now
    }
  }

  beforeUpdate(event: UpdateEvent<any>): void {
    if (!event.entity) return

    const updatedAt = event.metadata.updateDateColumn
    if (updatedAt) {
      event.entity[updatedAt.propertyName] = new Date()
    }
  }
}
