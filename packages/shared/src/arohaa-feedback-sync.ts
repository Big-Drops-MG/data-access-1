import { createHash } from "node:crypto"

import { feedbackItem, integrationSyncState, recipient } from "@workspace/db"
import type { Database } from "@workspace/db/client"
import { getContextLogger, maskEmail } from "@workspace/logger"
import { eq } from "drizzle-orm"

import {
  ArohaaFeedbackClientError,
  createArohaaFeedbackClient,
  type ArohaaFeedbackClient,
  type ArohaaFeedbackSubmission,
} from "./arohaa-feedback-client.js"
import type { ArohaaFeedbackSyncJobData } from "./arohaa-feedback-queue.js"
import { recordIntegrationResult } from "./integration-sync-state.js"
import { findOrCreateRecipient } from "./trigger-email.js"

export const AROHAA_FEEDBACK_INTEGRATION_NAME = "arohaa_feedback" as const

export type ArohaaFeedbackSyncEnv = {
  AROHAA_API_KEY?: string
  AROHAA_API_BASE_URL?: string
  AROHAA_FEEDBACK_SUBMISSIONS_PATH?: string
}

export type ProcessArohaaFeedbackSyncDeps = {
  db: Database
  env: ArohaaFeedbackSyncEnv
  client?: ArohaaFeedbackClient
  now?: Date
}

export type ArohaaFeedbackSyncResult = {
  kind: "skipped_unconfigured" | "synced"
  fetched: number
  inserted: number
  skippedDuplicate: number
  skippedInvalid: number
}

export function feedbackFormDedupeHash(arohaaSubmissionId: string): string {
  return createHash("sha256")
    .update(`feedback_form\0${arohaaSubmissionId.trim()}`, "utf8")
    .digest("hex")
}

export function buildFeedbackResponsePayload(
  submission: ArohaaFeedbackSubmission
): Record<string, unknown> {
  return {
    answers: submission.answers,
    form_version_id: submission.form_version_id ?? null,
    submitted_at: submission.submitted_at,
    external_user_id: submission.external_user_id ?? null,
    message_id: submission.message_id ?? null,
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message
  }
  return "arohaa feedback sync failed"
}

function parseSince(
  jobSince: string | undefined,
  lastSuccessAt: Date | null | undefined
): Date | null {
  if (jobSince?.trim()) {
    const parsed = new Date(jobSince)
    if (!Number.isNaN(parsed.getTime())) {
      return parsed
    }
  }
  return lastSuccessAt ?? null
}

async function resolveRecipientForSubmission(
  db: Database,
  submission: ArohaaFeedbackSubmission
): Promise<{ id: string } | null> {
  const email = submission.email?.trim() ?? ""
  const externalUserId = submission.external_user_id?.trim() ?? ""

  if (email) {
    const row = await findOrCreateRecipient(db, email, {
      externalUserId: externalUserId || null,
    })
    return { id: row.id }
  }

  if (!externalUserId) {
    return null
  }

  const [existing] = await db
    .select({ id: recipient.id })
    .from(recipient)
    .where(eq(recipient.externalUserId, externalUserId))
    .limit(1)

  return existing ?? null
}

export async function insertFeedbackFormSubmission(
  db: Database,
  submission: ArohaaFeedbackSubmission
): Promise<"inserted" | "duplicate"> {
  const arohaaSubmissionId = submission.submission_id.trim()
  const resolved = await resolveRecipientForSubmission(db, submission)
  const messageId = submission.message_id?.trim() || null

  const [inserted] = await db
    .insert(feedbackItem)
    .values({
      recipientId: resolved?.id ?? null,
      messageId,
      source: "feedback_form",
      provider: null,
      status: "pending",
      dedupeHash: feedbackFormDedupeHash(arohaaSubmissionId),
      arohaaSubmissionId,
      responsePayload: buildFeedbackResponsePayload(submission),
    })
    .onConflictDoNothing({
      target: feedbackItem.arohaaSubmissionId,
    })
    .returning({ id: feedbackItem.id })

  if (!inserted) {
    return "duplicate"
  }
  return "inserted"
}

async function readLastSuccessAt(db: Database): Promise<Date | null> {
  const [row] = await db
    .select({ lastSuccessAt: integrationSyncState.lastSuccessAt })
    .from(integrationSyncState)
    .where(eq(integrationSyncState.key, AROHAA_FEEDBACK_INTEGRATION_NAME))
    .limit(1)
  return row?.lastSuccessAt ?? null
}

export async function processArohaaFeedbackSyncJob(
  data: ArohaaFeedbackSyncJobData,
  deps: ProcessArohaaFeedbackSyncDeps
): Promise<ArohaaFeedbackSyncResult> {
  const apiKey = deps.env.AROHAA_API_KEY?.trim() ?? ""
  const baseUrl = deps.env.AROHAA_API_BASE_URL?.trim() ?? ""
  const log = getContextLogger().child({
    event_name: "arohaa.feedback_sync",
    trigger: data.trigger ?? "scheduled",
    request_id: data.request_id,
  })

  if (!apiKey || !baseUrl) {
    log.info(
      { event: "arohaa.feedback_sync.skipped_unconfigured" },
      "Arohaa feedback sync skipped: API key or base URL not configured"
    )
    return {
      kind: "skipped_unconfigured",
      fetched: 0,
      inserted: 0,
      skippedDuplicate: 0,
      skippedInvalid: 0,
    }
  }

  const client =
    deps.client ??
    createArohaaFeedbackClient({
      apiKey,
      baseUrl,
      path: deps.env.AROHAA_FEEDBACK_SUBMISSIONS_PATH,
    })

  let fetched = 0
  let inserted = 0
  let skippedDuplicate = 0
  let skippedInvalid = 0
  let cursor: string | null = null

  try {
    const lastSuccessAt = await readLastSuccessAt(deps.db)
    const since = parseSince(data.since, lastSuccessAt)

    for (let page = 0; page < 100; page += 1) {
      const response = await client.listSubmissions({
        since,
        cursor,
        limit: 100,
      })

      for (const item of response.items) {
        fetched += 1
        try {
          const result = await insertFeedbackFormSubmission(deps.db, item)
          if (result === "inserted") {
            inserted += 1
            log.info(
              {
                event: "arohaa.feedback_sync.inserted",
                arohaa_submission_id: item.submission_id,
                email_masked: item.email ? maskEmail(item.email) : undefined,
              },
              "Ingested Arohaa feedback form submission"
            )
          } else {
            skippedDuplicate += 1
          }
        } catch (error) {
          skippedInvalid += 1
          log.warn(
            {
              event: "arohaa.feedback_sync.item_failed",
              arohaa_submission_id: item.submission_id,
              err: errorMessage(error),
            },
            "Skipped invalid Arohaa feedback submission"
          )
        }
      }

      const next = response.next_cursor?.trim() || null
      if (!next || response.items.length === 0) {
        break
      }
      cursor = next
    }

    await recordIntegrationResult(deps.db, {
      name: AROHAA_FEEDBACK_INTEGRATION_NAME,
      ok: true,
    })

    log.info(
      {
        event: "arohaa.feedback_sync.completed",
        fetched,
        inserted,
        skipped_duplicate: skippedDuplicate,
        skipped_invalid: skippedInvalid,
      },
      "Arohaa feedback sync completed"
    )

    return {
      kind: "synced",
      fetched,
      inserted,
      skippedDuplicate,
      skippedInvalid,
    }
  } catch (error) {
    const message = errorMessage(error)
    await recordIntegrationResult(deps.db, {
      name: AROHAA_FEEDBACK_INTEGRATION_NAME,
      ok: false,
      error: message,
    }).catch(() => undefined)

    if (error instanceof ArohaaFeedbackClientError && error.code === "config") {
      return {
        kind: "skipped_unconfigured",
        fetched,
        inserted,
        skippedDuplicate,
        skippedInvalid,
      }
    }

    throw error
  }
}
