import { and, eq, inArray, sql } from "drizzle-orm"

import { message, recipient, suppressionEntry } from "@workspace/db"
import type { Database, DatabaseTransaction } from "@workspace/db/client"

import { writeAudit } from "./audit.js"

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type SuppressionDb = Database | DatabaseTransaction

const COMPLAINABLE_STATUSES = ["queued", "sent", "delivered"] as const

export type SuppressByEhIdResult = {
  suppressed: boolean
  created: boolean
  messageId: string | null
  recipientId: string | null
}

export async function suppressByEhId(
  db: SuppressionDb,
  ehId: string,
  reason = "yahoo-complaint"
): Promise<SuppressByEhIdResult> {
  const trimmed = ehId.trim().toLowerCase()
  if (!UUID_RE.test(trimmed)) {
    return {
      suppressed: false,
      created: false,
      messageId: null,
      recipientId: null,
    }
  }

  const messageId = trimmed
  const [row] = await db
    .select({
      messageId: message.id,
      recipientId: message.recipientId,
      emailHash: recipient.emailHash,
    })
    .from(message)
    .innerJoin(recipient, eq(recipient.id, message.recipientId))
    .where(eq(message.id, messageId))
    .limit(1)

  if (!row) {
    return {
      suppressed: false,
      created: false,
      messageId: null,
      recipientId: null,
    }
  }

  const now = new Date()
  await db
    .update(message)
    .set({ status: "complained", updatedAt: now })
    .where(
      and(
        eq(message.id, row.messageId),
        inArray(message.status, [...COMPLAINABLE_STATUSES])
      )
    )

  const inserted = await db
    .insert(suppressionEntry)
    .values({
      emailHash: row.emailHash,
      recipientId: row.recipientId,
      scope: "global",
      source: "complaint",
      reason,
      createdAt: now,
    })
    .onConflictDoNothing({
      target: [suppressionEntry.emailHash, suppressionEntry.scope],
      where: sql`${suppressionEntry.removedAt} IS NULL AND ${suppressionEntry.offerId} IS NULL`,
    })
    .returning({ id: suppressionEntry.id })

  const created = inserted.length > 0
  if (created) {
    await writeAudit(db, {
      actor: { type: "system" },
      action: "recipient.complaint_suppressed",
      objectType: "recipient",
      objectId: row.recipientId,
      after: {
        message_id: row.messageId,
        email_hash: row.emailHash,
        suppression_source: "complaint",
        reason,
      },
    })
  }

  return {
    suppressed: true,
    created,
    messageId: row.messageId,
    recipientId: row.recipientId,
  }
}
