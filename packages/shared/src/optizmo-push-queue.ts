import { suppressionEntry } from "@workspace/db"
import type { Database, DatabaseTransaction } from "@workspace/db/client"
import { getContextLogger } from "@workspace/logger"
import { eq, sql } from "drizzle-orm"

import { SYNC_QUEUE_NAME } from "./optizmo-queue.js"
import { uuidSchema } from "./schemas.js"

export const OPTIZMO_PUSH_OPTOUT_JOB_NAME = "optizmo-push-optout"

export const OPTIZMO_PUSH_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 60_000 },
  removeOnComplete: { count: 1_000 },
  removeOnFail: { count: 5_000 },
}

export type OptizmoPushOptoutJobData = {
  suppressionEntryId: string
  offerId: string
  recipientId: string
}

export type OptizmoPushQueueLike = {
  add: (
    name: string,
    data: OptizmoPushOptoutJobData,
    opts?: {
      jobId?: string
      attempts?: number
      backoff?: { type: "exponential"; delay: number }
      removeOnComplete?: { count: number }
      removeOnFail?: { count: number }
    }
  ) => Promise<unknown>
}

export function isOptizmoPushEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return env.OPTIZMO_PUSH_ENABLED?.trim().toLowerCase() === "true"
}

export function optizmoPushJobId(suppressionEntryId: string): string {
  return `optizmo-push-${suppressionEntryId}`
}

export async function enqueueOptizmoPushOptoutJob(
  queue: OptizmoPushQueueLike,
  data: OptizmoPushOptoutJobData,
  env: Record<string, string | undefined> = process.env
): Promise<boolean> {
  if (!isOptizmoPushEnabled(env)) {
    return false
  }
  const suppressionEntryId = uuidSchema.parse(data.suppressionEntryId)
  const offerId = uuidSchema.parse(data.offerId)
  const recipientId = uuidSchema.parse(data.recipientId)

  await queue.add(
    OPTIZMO_PUSH_OPTOUT_JOB_NAME,
    { suppressionEntryId, offerId, recipientId },
    {
      ...OPTIZMO_PUSH_JOB_OPTIONS,
      jobId: optizmoPushJobId(suppressionEntryId),
    }
  )
  return true
}

/**
 * Worker hook for pushing custom_unsubscribe entries back to Optizmo.
 * Disabled behind OPTIZMO_PUSH_ENABLED=false until Optizmo's submit-opt-out
 * API format is verified.
 */
export async function processOptizmoPushOptoutJob(
  db: Database | DatabaseTransaction,
  data: OptizmoPushOptoutJobData,
  env: Record<string, string | undefined> = process.env
): Promise<{ status: "skipped" | "unimplemented" }> {
  const logger = getContextLogger()
  if (!isOptizmoPushEnabled(env)) {
    await db
      .update(suppressionEntry)
      .set({
        optizmoPushStatus: "skipped",
        optizmoPushLastError: "OPTIZMO_PUSH_ENABLED is false",
      })
      .where(eq(suppressionEntry.id, data.suppressionEntryId))
    logger.info(
      {
        event: "optizmo.push_optout.skipped",
        queue: SYNC_QUEUE_NAME,
        suppression_entry_id: data.suppressionEntryId,
        offer_id: data.offerId,
      },
      "Optizmo push opt-out disabled by OPTIZMO_PUSH_ENABLED"
    )
    return { status: "skipped" }
  }

  await db
    .update(suppressionEntry)
    .set({
      optizmoPushStatus: "failed",
      optizmoPushAttempts: sql`${suppressionEntry.optizmoPushAttempts} + 1`,
      optizmoPushLastError:
        "Optizmo submit-opt-out API endpoint is not yet verified",
    })
    .where(eq(suppressionEntry.id, data.suppressionEntryId))
  return { status: "unimplemented" }
}
