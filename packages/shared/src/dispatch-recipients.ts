import {
  recipient,
  recipientPreference,
  type Recipient,
  type Send,
} from "@workspace/db"
import type { Database, DatabaseTransaction } from "@workspace/db/client"
import {
  and,
  asc,
  count,
  eq,
  gt,
  isNull,
  like,
  notExists,
  notLike,
  or,
  sql,
  type SQL,
} from "drizzle-orm"

import { DIGITAL_BULLDOGS_EXTERNAL_ID_PREFIX } from "./digital-bulldogs-client.js"
import { isTransactionalEmailType } from "./send-checks.js"
import type { TriggerEmailType } from "./trigger-email.js"

export const DISPATCH_RECIPIENT_PAGE_SIZE = 1000

export type DispatchAudience = "lead" | "seed"

export type DispatchRecipientPage = Pick<Recipient, "id" | "email">

export type CountDispatchRecipientsInput = {
  categoryId: string
  emailType: TriggerEmailType
  audience?: DispatchAudience
}

export type LoadDispatchRecipientPageInput = CountDispatchRecipientsInput & {
  afterId?: string | null
  limit?: number
}

function clampPageLimit(limit: number | undefined): number {
  if (limit === undefined) {
    return DISPATCH_RECIPIENT_PAGE_SIZE
  }
  if (!Number.isFinite(limit) || limit < 1) {
    return 1
  }
  return Math.min(Math.floor(limit), DISPATCH_RECIPIENT_PAGE_SIZE)
}

function audienceCondition(audience: DispatchAudience | undefined): SQL | null {
  const pattern = `${DIGITAL_BULLDOGS_EXTERNAL_ID_PREFIX}%`
  if (audience === "seed") {
    return like(recipient.externalUserId, pattern)
  }
  if (audience === "lead") {
    return (
      or(
        isNull(recipient.externalUserId),
        notLike(recipient.externalUserId, pattern)
      ) ?? null
    )
  }
  return null
}

function buildDispatchRecipientConditions(
  db: Database | DatabaseTransaction,
  input: CountDispatchRecipientsInput,
  afterId?: string | null
): SQL[] {
  const conditions: SQL[] = [eq(recipient.status, "active")]
  const audienceFilter = audienceCondition(input.audience)
  if (audienceFilter) {
    conditions.push(audienceFilter)
  }
  if (afterId) {
    conditions.push(gt(recipient.id, afterId))
  }

  if (!isTransactionalEmailType(input.emailType)) {
    conditions.push(
      notExists(
        db
          .select({ one: sql`1` })
          .from(recipientPreference)
          .where(
            and(
              eq(recipientPreference.recipientId, recipient.id),
              eq(recipientPreference.categoryId, input.categoryId),
              eq(recipientPreference.optedOut, true)
            )
          )
      )
    )
  }

  return conditions
}

export function resolveAudienceTargetCount(
  eligibleCount: number,
  mode: Send["volumeMode"],
  value: number
): number {
  if (!Number.isFinite(eligibleCount) || eligibleCount <= 0) {
    return 0
  }
  if (!Number.isFinite(value) || value <= 0) {
    return 0
  }
  if (mode === "absolute") {
    return Math.min(Math.floor(eligibleCount), Math.floor(value))
  }
  if (value >= 100) {
    return Math.floor(eligibleCount)
  }
  return Math.min(
    Math.floor(eligibleCount),
    Math.ceil((eligibleCount * value) / 100)
  )
}

export async function countDispatchRecipients(
  db: Database | DatabaseTransaction,
  input: CountDispatchRecipientsInput
): Promise<number> {
  const conditions = buildDispatchRecipientConditions(db, input)
  const [row] = await db
    .select({ value: count() })
    .from(recipient)
    .where(and(...conditions))
  return Number(row?.value ?? 0)
}

export async function loadDispatchRecipientPage(
  db: Database | DatabaseTransaction,
  input: LoadDispatchRecipientPageInput
): Promise<DispatchRecipientPage[]> {
  const limit = clampPageLimit(input.limit)
  const afterId = input.afterId?.trim() || null
  const conditions = buildDispatchRecipientConditions(db, input, afterId)

  return db
    .select({
      id: recipient.id,
      email: recipient.email,
    })
    .from(recipient)
    .where(and(...conditions))
    .orderBy(asc(recipient.id))
    .limit(limit)
}
