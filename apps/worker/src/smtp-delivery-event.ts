import { randomUUID } from "node:crypto"

import { message } from "@workspace/db"
import type { Database } from "@workspace/db/client"
import {
  enqueueEventsJob,
  isDuplicateBullmqJob,
  type EventsQueue,
} from "@workspace/shared"
import { eq } from "drizzle-orm"

export function smtpDeliveryJobId(messageId: string): string {
  return `smtp-delivered-${messageId}`
}

export async function enqueueSmtpDeliveryEvent(
  db: Database,
  queue: EventsQueue,
  messageId: string,
  now: Date = new Date()
): Promise<void> {
  const [row] = await db
    .select({
      id: message.id,
      status: message.status,
      sesMessageId: message.sesMessageId,
    })
    .from(message)
    .where(eq(message.id, messageId))
    .limit(1)

  const providerMessageId = row?.sesMessageId?.trim() ?? ""
  if (!row || row.status !== "sent" || providerMessageId === "") {
    return
  }

  const eventTime = now.toISOString()
  try {
    await enqueueEventsJob(queue, {
      sns_message_id: smtpDeliveryJobId(row.id),
      message_id: row.id,
      event_type: "delivered",
      event_timestamp: eventTime,
      records: [
        {
          event_id: randomUUID(),
          event_type: "sent",
          event_time: eventTime,
          ses_message_id: providerMessageId,
        },
        {
          event_id: randomUUID(),
          event_type: "delivered",
          event_time: eventTime,
          ses_message_id: providerMessageId,
          smtp_status: "250",
        },
      ],
    })
  } catch (error) {
    if (!isDuplicateBullmqJob(error)) {
      throw error
    }
  }
}
