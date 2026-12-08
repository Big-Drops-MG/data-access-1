import { and, eq, inArray, like, sql } from "drizzle-orm"

import { integrationSyncState, recipient } from "@workspace/db"
import type { Database, DatabaseTransaction } from "@workspace/db/client"
import { getContextLogger } from "@workspace/logger"

import {
  DIGITAL_BULLDOGS_EXTERNAL_ID_PREFIX,
  DigitalBulldogsClientError,
  createDigitalBulldogsClient,
  resolveDigitalBulldogsApiKey,
  splitFullName,
  type DigitalBulldogsClient,
  type DigitalBulldogsSeedRow,
} from "./digital-bulldogs-client.js"
import type { DigitalBulldogsSeedSyncJobData } from "./digital-bulldogs-queue.js"
import { hashEmail } from "./email.js"
import { recordIntegrationResult } from "./integration-sync-state.js"

export const DIGITAL_BULLDOGS_INTEGRATION_NAME = "digital_bulldogs" as const
export const DIGITAL_BULLDOGS_UPSERT_CHUNK_SIZE = 250

export type DigitalBulldogsSeedSyncEnv = {
  DIGITAL_BULLDOGS_API_KEY?: string
  DIGITAL_BULLDOGS_API_BASE_URL?: string
}

export type DigitalBulldogsSeedSyncResult =
  | {
      kind: "skipped_unconfigured"
      fetched: 0
      upserted: 0
      deactivated: 0
    }
  | {
      kind: "synced"
      fetched: number
      upserted: number
      deactivated: number
    }

export type ProcessDigitalBulldogsSeedSyncDeps = {
  db: Database
  env: DigitalBulldogsSeedSyncEnv
  client?: DigitalBulldogsClient
}

type Db = Database | DatabaseTransaction

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message
  }
  return "Digital Bulldogs seed sync failed"
}

export function digitalBulldogsExternalUserId(email: string): string {
  return `${DIGITAL_BULLDOGS_EXTERNAL_ID_PREFIX}${hashEmail(email)}`
}

export async function upsertDigitalBulldogsRecipients(
  db: Db,
  rows: DigitalBulldogsSeedRow[],
  now: Date = new Date()
): Promise<number> {
  let upserted = 0
  for (let i = 0; i < rows.length; i += DIGITAL_BULLDOGS_UPSERT_CHUNK_SIZE) {
    const chunk = rows.slice(i, i + DIGITAL_BULLDOGS_UPSERT_CHUNK_SIZE)
    const values = chunk.map((row) => {
      const names = splitFullName(row.fullName)
      return {
        email: row.email,
        emailHash: hashEmail(row.email),
        firstName: names.firstName,
        lastName: names.lastName,
        externalUserId: digitalBulldogsExternalUserId(row.email),
        status: "active" as const,
        updatedAt: now,
      }
    })

    await db
      .insert(recipient)
      .values(values)
      .onConflictDoUpdate({
        target: recipient.email,
        set: {
          emailHash: sql`excluded.email_hash`,
          firstName: sql`excluded.first_name`,
          lastName: sql`excluded.last_name`,
          externalUserId: sql`excluded.external_user_id`,
          status: sql`'active'`,
          updatedAt: sql`excluded.updated_at`,
        },
      })
    upserted += chunk.length
  }
  return upserted
}

export async function deactivateMissingDigitalBulldogsRecipients(
  db: Db,
  activeEmails: ReadonlySet<string>,
  now: Date = new Date()
): Promise<number> {
  const tagged = await db
    .select({
      id: recipient.id,
      email: recipient.email,
      status: recipient.status,
    })
    .from(recipient)
    .where(
      like(recipient.externalUserId, `${DIGITAL_BULLDOGS_EXTERNAL_ID_PREFIX}%`)
    )

  const toDeactivate = tagged
    .filter(
      (row) => row.status === "active" && !activeEmails.has(String(row.email))
    )
    .map((row) => row.id)

  if (toDeactivate.length === 0) {
    return 0
  }

  let deactivated = 0
  for (
    let i = 0;
    i < toDeactivate.length;
    i += DIGITAL_BULLDOGS_UPSERT_CHUNK_SIZE
  ) {
    const chunk = toDeactivate.slice(i, i + DIGITAL_BULLDOGS_UPSERT_CHUNK_SIZE)
    const updated = await db
      .update(recipient)
      .set({
        status: "bounced",
        updatedAt: now,
      })
      .where(
        and(
          inArray(recipient.id, chunk),
          eq(recipient.status, "active"),
          like(
            recipient.externalUserId,
            `${DIGITAL_BULLDOGS_EXTERNAL_ID_PREFIX}%`
          )
        )
      )
      .returning({ id: recipient.id })
    deactivated += updated.length
  }
  return deactivated
}

export async function getDigitalBulldogsSyncState(db: Database): Promise<{
  last_success_at: string | null
  last_attempt_at: string | null
  status: string | null
  last_error: string | null
  consecutive_failures: number
} | null> {
  const [row] = await db
    .select()
    .from(integrationSyncState)
    .where(eq(integrationSyncState.key, DIGITAL_BULLDOGS_INTEGRATION_NAME))
    .limit(1)
  if (!row) {
    return null
  }
  return {
    last_success_at: row.lastSuccessAt?.toISOString() ?? null,
    last_attempt_at: row.lastAttemptAt?.toISOString() ?? null,
    status: row.status,
    last_error: row.lastError,
    consecutive_failures: row.consecutiveFailures,
  }
}

export async function processDigitalBulldogsSeedSyncJob(
  data: DigitalBulldogsSeedSyncJobData,
  deps: ProcessDigitalBulldogsSeedSyncDeps
): Promise<DigitalBulldogsSeedSyncResult> {
  const apiKey = resolveDigitalBulldogsApiKey(deps.env)
  const baseUrl = deps.env.DIGITAL_BULLDOGS_API_BASE_URL?.trim() ?? ""
  const log = getContextLogger().child({
    event_name: "digital_bulldogs.seed_sync",
    trigger: data.trigger ?? "scheduled",
    request_id: data.request_id,
  })

  if (!apiKey) {
    log.info(
      { event: "digital_bulldogs.seed_sync.skipped_unconfigured" },
      "Digital Bulldogs seed sync skipped: API key not configured"
    )
    return {
      kind: "skipped_unconfigured",
      fetched: 0,
      upserted: 0,
      deactivated: 0,
    }
  }

  const client =
    deps.client ??
    createDigitalBulldogsClient({
      apiKey,
      baseUrl: baseUrl || undefined,
    })

  try {
    const rows = await client.fetchSeedList()
    const now = new Date()
    const activeEmails = new Set(rows.map((row) => row.email))
    const upserted = await upsertDigitalBulldogsRecipients(deps.db, rows, now)
    const deactivated = await deactivateMissingDigitalBulldogsRecipients(
      deps.db,
      activeEmails,
      now
    )

    await recordIntegrationResult(deps.db, {
      name: DIGITAL_BULLDOGS_INTEGRATION_NAME,
      ok: true,
      now,
    })

    log.info(
      {
        event: "digital_bulldogs.seed_sync.completed",
        fetched: rows.length,
        upserted,
        deactivated,
      },
      "Digital Bulldogs seed sync completed"
    )

    return {
      kind: "synced",
      fetched: rows.length,
      upserted,
      deactivated,
    }
  } catch (error) {
    const message = errorMessage(error)
    await recordIntegrationResult(deps.db, {
      name: DIGITAL_BULLDOGS_INTEGRATION_NAME,
      ok: false,
      error: message,
    }).catch(() => undefined)

    if (
      error instanceof DigitalBulldogsClientError &&
      error.code === "config"
    ) {
      return {
        kind: "skipped_unconfigured",
        fetched: 0,
        upserted: 0,
        deactivated: 0,
      }
    }

    throw error
  }
}
