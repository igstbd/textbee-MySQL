import { Repository } from 'typeorm'
import {
  PERMISSION_DENIED,
  hoursSincePermissionFailure,
  needsSmsPermission,
  permissionFailureAt,
} from '../notifications/rules/sms-permission'
import { DeviceEntity, SmsEntity } from '../database/entities/gateway.entity'
import { SMSType } from './sms-type.enum'

export interface SmsPermissionStatus {
  needsSmsPermission: boolean | null
  hoursSinceFailure: number | null
  deviceId: string | null
  deviceName: string | null
  failedAt: Date | null
  source: 'failure' | 'heartbeat' | null
}

const HEARTBEAT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/** True while a report from the last 7 days says the SMS permission is off. */
export const reportsSmsPermissionOff = (device: any, now: Date): boolean => {
  const state = device?.appStateInfo
  const reportedAt = new Date(state?.lastUpdated).getTime()
  return (
    state?.hasSendSmsPermission === false &&
    reportedAt >= now.getTime() - HEARTBEAT_WINDOW_MS
  )
}

const deviceLabel = (device: any): string | null =>
  device?.name || [device?.brand, device?.model].filter(Boolean).join(' ') || null

// Two indexed reads: the latest outgoing message ({user, createdAt, _id}),
// then its device only when that message failed for a missing permission.
export async function loadSmsPermissionStatus(
  smsRepository: Repository<SmsEntity> | any,
  deviceRepository: Repository<DeviceEntity> | any,
  userId: string | any,
  now: Date,
  options: { includeHeartbeat?: boolean } = {},
): Promise<SmsPermissionStatus> {
  const last = await smsRepository.findOne({
    where: { user: userId, type: SMSType.SENT },
    order: { createdAt: 'DESC', _id: 'DESC' },
  })

  const blocked =
    last?.status === 'failed' && last?.errorCode === PERMISSION_DENIED
  const device: any =
    blocked && last.device
      ? await deviceRepository.findOne({
          where: { _id: last.device },
        })
      : null

  const needs = needsSmsPermission(last, device)
  if (needs) {
    return {
      needsSmsPermission: true,
      hoursSinceFailure: hoursSincePermissionFailure(last, device, now) ?? null,
      deviceId: last.device ? String(last.device) : null,
      deviceName: deviceLabel(device),
      failedAt: new Date(permissionFailureAt(last)),
      source: 'failure',
    }
  }

  if (options.includeHeartbeat) {
    const cutoff = new Date(now.getTime() - HEARTBEAT_WINDOW_MS)
    const reporting = await deviceRepository
      .createQueryBuilder('device')
      .where('device.user = :userId', { userId })
      .andWhere('device.enabled = :enabled', { enabled: true })
      .andWhere(
        "JSON_UNQUOTE(JSON_EXTRACT(device.appStateInfo, '$.hasSendSmsPermission')) = 'false'",
      )
      .andWhere(
        "JSON_UNQUOTE(JSON_EXTRACT(device.appStateInfo, '$.lastUpdated')) >= :cutoff",
        { cutoff: cutoff.toISOString() },
      )
      .andWhere('device.lastHeartbeat >= :cutoff', { cutoff })
      .getMany()
    // A send that worked after the report means the report is stale.
    const sentAt =
      last?.status === 'sent' || last?.status === 'delivered'
        ? new Date(last.updatedAt ?? last.createdAt).getTime()
        : undefined
    const current = reporting.filter(
      (d) =>
        sentAt === undefined ||
        String(d._id) !== String(last.device) ||
        !(new Date(d.appStateInfo?.lastUpdated as any).getTime() < sentAt),
    )
    if (current.length > 0) {
      const latest = current.reduce((a, b) =>
        new Date(b.lastHeartbeat).getTime() > new Date(a.lastHeartbeat).getTime()
          ? b
          : a,
      )
      return {
        needsSmsPermission: true,
        hoursSinceFailure: null,
        deviceId: String(latest._id),
        deviceName: deviceLabel(latest),
        failedAt: null,
        source: 'heartbeat',
      }
    }
  }

  return {
    needsSmsPermission: needs ?? null,
    hoursSinceFailure: null,
    deviceId: null,
    deviceName: null,
    failedAt: null,
    source: null,
  }
}
