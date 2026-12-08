import { and, count, desc, eq, like, lt, type SQL } from "drizzle-orm"

import { recipient, type Recipient } from "@workspace/db"
import { getDb, type Database } from "@workspace/db/client"
import {
  DIGITAL_BULLDOGS_EXTERNAL_ID_PREFIX,
  AppError,
} from "@workspace/shared"

export const DIGITAL_BULLDOGS_LIST_DEFAULT_LIMIT = 50
export const DIGITAL_BULLDOGS_LIST_MAX_LIMIT = 100

export type DigitalBulldogsSeedListItem = {
  id: string
  email: string
  first_name: string | null
  last_name: string | null
  status: Recipient["status"]
  updated_at: string
}

export type ListDigitalBulldogsSeedsInput = {
  limit: number
  cursor?: string
  status?: Recipient["status"]
}

export type ListDigitalBulldogsSeedsResult = {
  data: DigitalBulldogsSeedListItem[]
  next_cursor: string | null
  total: number
  active: number
  bounced: number
}

function digitalBulldogsTagged(): SQL {
  return like(
    recipient.externalUserId,
    `${DIGITAL_BULLDOGS_EXTERNAL_ID_PREFIX}%`
  )
}

export async function countDigitalBulldogsSeeds(
  db: Database = getDb()
): Promise<{ total: number; active: number; bounced: number }> {
  const tagged = digitalBulldogsTagged()
  const [[totalRow], [activeRow], [bouncedRow]] = await Promise.all([
    db.select({ value: count() }).from(recipient).where(tagged),
    db
      .select({ value: count() })
      .from(recipient)
      .where(and(tagged, eq(recipient.status, "active"))),
    db
      .select({ value: count() })
      .from(recipient)
      .where(and(tagged, eq(recipient.status, "bounced"))),
  ])

  return {
    total: Number(totalRow?.value ?? 0),
    active: Number(activeRow?.value ?? 0),
    bounced: Number(bouncedRow?.value ?? 0),
  }
}

export async function listDigitalBulldogsSeeds(
  input: ListDigitalBulldogsSeedsInput,
  db: Database = getDb()
): Promise<ListDigitalBulldogsSeedsResult> {
  if (
    !Number.isInteger(input.limit) ||
    input.limit < 1 ||
    input.limit > DIGITAL_BULLDOGS_LIST_MAX_LIMIT
  ) {
    throw AppError.validationFailed([
      {
        path: "limit",
        message: `Must be an integer from 1 to ${DIGITAL_BULLDOGS_LIST_MAX_LIMIT}`,
      },
    ])
  }

  const conditions: SQL[] = [digitalBulldogsTagged()]
  if (input.status) {
    conditions.push(eq(recipient.status, input.status))
  }
  if (input.cursor) {
    conditions.push(lt(recipient.id, input.cursor))
  }

  const where = and(...conditions)

  const [rows, counts] = await Promise.all([
    db
      .select({
        id: recipient.id,
        email: recipient.email,
        firstName: recipient.firstName,
        lastName: recipient.lastName,
        status: recipient.status,
        updatedAt: recipient.updatedAt,
      })
      .from(recipient)
      .where(where)
      .orderBy(desc(recipient.id))
      .limit(input.limit + 1),
    countDigitalBulldogsSeeds(db),
  ])

  const page = rows.slice(0, input.limit)
  const next = rows.length > input.limit ? (page.at(-1)?.id ?? null) : null

  return {
    data: page.map((row) => ({
      id: row.id,
      email: String(row.email),
      first_name: row.firstName,
      last_name: row.lastName,
      status: row.status,
      updated_at: row.updatedAt.toISOString(),
    })),
    next_cursor: next,
    total: counts.total,
    active: counts.active,
    bounced: counts.bounced,
  }
}
