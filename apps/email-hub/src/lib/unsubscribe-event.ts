import { randomUUID } from "node:crypto"

import { message } from "@workspace/db"
import type { Database } from "@workspace/db/client"
import {
  enqueueEventsJob,
  isDuplicateBullmqJob,
  type EventsQueue,
} from "@workspace/shared"
import { and, desc, eq, isNotNull } from "drizzle-orm"

import { getEventsQueue } from "@/lib/events-queue"

export type HubUnsubscribeEventTarget =
  | { kind: "message"; messageId: string }
  | {
      kind: "offer"
      recipientId: string
      offerId: string
      sendId?: string | null
    }

export type EnqueueHubUnsubscribeEventInput = {
  target: HubUnsubscribeEventTarget
  userAgent?: string | null
  requestId?: string | null
  now?: Date
}

async function resolveMessageForUnsubscribe(
  db: Database,
  target: HubUnsubscribeEventTarget
): Promise<{ id: string; sesMessageId: string } | null> {
  if (target.kind === "message") {
    const [row] = await db
      .select({ id: message.id, sesMessageId: message.sesMessageId })
      .from(message)
      .where(eq(message.id, target.messageId))
      .limit(1)
    const sesMessageId = row?.sesMessageId?.trim() ?? ""
    return row && sesMessageId !== "" ? { id: row.id, sesMessageId } : null
  }

  const conditions = [
    eq(message.recipientId, target.recipientId),
    eq(message.offerId, target.offerId),
    isNotNull(message.sesMessageId),
  ]
  if (target.sendId) {
    conditions.push(eq(message.sendId, target.sendId))
  }

  const [row] = await db
    .select({ id: message.id, sesMessageId: message.sesMessageId })
    .from(message)
    .where(and(...conditions))
    .orderBy(desc(message.sentAt), desc(message.createdAt))
    .limit(1)

  const sesMessageId = row?.sesMessageId?.trim() ?? ""
  return row && sesMessageId !== "" ? { id: row.id, sesMessageId } : null
}

export async function enqueueHubUnsubscribeEvent(
  db: Database,
  input: EnqueueHubUnsubscribeEventInput,
  queue?: EventsQueue
): Promise<boolean> {
  if (!queue && !process.env.REDIS_URL?.trim()) {
    return false
  }

  const resolved = await resolveMessageForUnsubscribe(db, input.target)
  if (!resolved) {
    return false
  }

  const now = input.now ?? new Date()
  const eventTime = now.toISOString()
  const jobId = `hub-unsub-${resolved.id}`
  const targetQueue = queue ?? getEventsQueue()

  try {
    await enqueueEventsJob(targetQueue, {
      sns_message_id: jobId,
      message_id: resolved.id,
      ...(input.requestId ? { request_id: input.requestId } : {}),
      event_type: "unsubscribe",
      event_timestamp: eventTime,
      records: [
        {
          event_id: randomUUID(),
          event_type: "unsubscribe",
          event_time: eventTime,
          ses_message_id: resolved.sesMessageId,
          user_agent: input.userAgent ?? null,
        },
      ],
    })
    return true
  } catch (error) {
    if (isDuplicateBullmqJob(error)) {
      return true
    }
    return false
  }
}
