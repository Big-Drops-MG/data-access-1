import { and, eq, isNotNull } from "drizzle-orm"
import type { Queue } from "bullmq"

import { offer, type Offer } from "@workspace/db"
import type { Database } from "@workspace/db/client"
import { getContextLogger } from "@workspace/logger"

import {
  AppEncryptionError,
  encryptWithAppKey,
  readAppEncryptionKeyFromEnv,
} from "./app-encryption.js"
import { closeAlert, openAlert } from "./alerts.js"
import { writeAudit, type AuditActor } from "./audit.js"
import { AppError } from "./errors.js"
import {
  fetchEverflowOfferById,
  type EverflowOfferDetail,
} from "./everflow-client.js"
import {
  enqueueEverflowRefreshJob,
  EVERFLOW_REFRESH_JOB_NAME,
  type EverflowRefreshJobData,
  type EverflowRefreshTrigger,
} from "./everflow-queue.js"
import { recordIntegrationResult } from "./integration-sync-state.js"
import { enqueueOptizmoSyncJob } from "./optizmo-queue.js"
import { uuidSchema } from "./schemas.js"

export const EVERFLOW_INTEGRATION_NAME = "everflow" as const
export const OFFER_UNSUBSCRIBE_URL_CHANGED_ALERT_TYPE =
  "offer_unsubscribe_url_changed" as const
export const EVERFLOW_OFFER_REFRESH_FAILED_ALERT_TYPE =
  "everflow_offer_refresh_failed" as const

export { EVERFLOW_REFRESH_JOB_NAME }

export function offerUnsubscribeUrlChangedDedupeKey(offerId: string): string {
  return `offer_unsub_url:${offerId}`
}

export function everflowRefreshFailedDedupeKey(offerId: string): string {
  return `everflow_refresh:${offerId}`
}

export type EverflowRefreshEnv = {
  EVERFLOW_API_KEY?: string
  EVERFLOW_API_BASE_URL?: string
  APP_ENCRYPTION_KEY?: string
}

export type RefreshOfferFromEverflowActor =
  | { type: "user"; id: string; requestId?: string | null }
  | { type: "system"; requestId?: string | null }

export type ProcessEverflowRefreshDeps = {
  db: Database
  env: EverflowRefreshEnv
  syncQueue?: Pick<Queue<EverflowRefreshJobData>, "add" | "getJob">
  fetchOffer?: (offerId: number) => Promise<EverflowOfferDetail>
  encryptionKey?: string
  now?: Date
  permanentFailure?: (message: string) => Error
  enqueueOptizmoSync?: (offerId: string) => Promise<void>
}

export type EverflowRefreshResult =
  | { kind: "fanout"; enqueued: number }
  | {
      kind: "offer"
      offerId: string
      everflowOfferId: number
      unsubscribeUrlChanged: boolean
      row: Offer
    }

class EverflowPermanentFailure extends Error {
  constructor(message: string) {
    super(message)
    this.name = "EverflowPermanentFailure"
  }
}

function throwPermanent(
  deps: ProcessEverflowRefreshDeps,
  message: string
): never {
  if (deps.permanentFailure) {
    throw deps.permanentFailure(message)
  }
  throw new EverflowPermanentFailure(message)
}

function isPermanentFailure(
  error: unknown,
  deps: ProcessEverflowRefreshDeps
): boolean {
  if (error instanceof EverflowPermanentFailure) {
    return true
  }
  if (error instanceof Error && error.name === "UnrecoverableError") {
    return true
  }
  if (deps.permanentFailure && error instanceof Error) {
    try {
      const sample = deps.permanentFailure("probe")
      return error.name === sample.name
    } catch {
      return false
    }
  }
  return false
}

export function normalizeStoredUnsubscribeUrl(
  value: string | null | undefined
): string | null {
  if (typeof value !== "string") {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function mapOfferStatus(status: string): "active" | "inactive" {
  return status.trim().toLowerCase() === "active" ? "active" : "inactive"
}

function buildTrackingLinks(detail: EverflowOfferDetail) {
  return {
    tracking_url: detail.tracking_url,
    impression_tracking_url: detail.impression_tracking_url,
    redirect_tracking_url: detail.redirect_tracking_url,
    urls: detail.urls,
  }
}

function buildCreatives(detail: EverflowOfferDetail) {
  return detail.creatives.map((row) => ({
    network_offer_creative_id: row.network_offer_creative_id,
    name: row.name,
    creative_type: row.creative_type,
    creative_status: row.creative_status,
    resource_url: row.resource_url,
  }))
}

function auditActorFrom(
  actor: RefreshOfferFromEverflowActor | undefined
): AuditActor {
  if (actor?.type === "user") {
    return { type: "user", id: actor.id }
  }
  return { type: "system" }
}

async function failOfferRefresh(
  db: Database,
  input: {
    offerId: string
    message: string
    now: Date
  }
): Promise<void> {
  await openAlert(db, {
    type: EVERFLOW_OFFER_REFRESH_FAILED_ALERT_TYPE,
    severity: "warning",
    dedupeKey: everflowRefreshFailedDedupeKey(input.offerId),
    payload: {
      offer_id: input.offerId,
      message: input.message,
    },
    now: input.now,
    refreshPayload: true,
  })
  await recordIntegrationResult(db, {
    name: EVERFLOW_INTEGRATION_NAME,
    ok: false,
    error: input.message,
    now: input.now,
  })
}

export async function refreshOfferFromEverflow(
  offerId: string,
  deps: ProcessEverflowRefreshDeps & {
    actor?: RefreshOfferFromEverflowActor
    trigger?: EverflowRefreshTrigger
  }
): Promise<Extract<EverflowRefreshResult, { kind: "offer" }>> {
  const db = deps.db
  const now = deps.now ?? new Date()
  const logger = getContextLogger()
  const started = Date.now()
  const parsedOfferId = uuidSchema.parse(offerId)
  const fetchOffer =
    deps.fetchOffer ??
    ((everflowId: number) =>
      fetchEverflowOfferById(everflowId, {
        apiKey: deps.env.EVERFLOW_API_KEY,
        baseUrl: deps.env.EVERFLOW_API_BASE_URL,
      }))

  const [row] = await db
    .select()
    .from(offer)
    .where(eq(offer.id, parsedOfferId))
    .limit(1)

  if (!row) {
    throw AppError.notFound([{ path: "id", message: "Offer not found" }])
  }
  if (row.everflowOfferId == null) {
    throw AppError.validationFailed([
      {
        path: "id",
        message: "Offer is not linked to an Everflow offer ID",
      },
    ])
  }

  const everflowOfferId = row.everflowOfferId
  let detail: EverflowOfferDetail
  try {
    detail = await fetchOffer(everflowOfferId)
    await recordIntegrationResult(db, {
      name: EVERFLOW_INTEGRATION_NAME,
      ok: true,
      now,
    })
    logger.info(
      {
        event: "everflow.offer_refresh",
        integration: EVERFLOW_INTEGRATION_NAME,
        operation: "refresh_offer",
        status: "ok",
        duration_ms: Date.now() - started,
        offer_id: parsedOfferId,
        everflow_offer_id: everflowOfferId,
        trigger: deps.trigger ?? "manual",
      },
      "Everflow offer refreshed"
    )
  } catch (error) {
    const message =
      error instanceof AppError
        ? (error.details[0]?.message ?? error.message)
        : error instanceof Error
          ? error.message
          : "Everflow refresh failed"
    await failOfferRefresh(db, {
      offerId: parsedOfferId,
      message,
      now,
    })
    logger.warn(
      {
        event: "everflow.offer_refresh",
        integration: EVERFLOW_INTEGRATION_NAME,
        operation: "refresh_offer",
        status: "error",
        duration_ms: Date.now() - started,
        offer_id: parsedOfferId,
        everflow_offer_id: everflowOfferId,
        trigger: deps.trigger ?? "manual",
      },
      "Everflow offer refresh failed"
    )
    throw error
  }

  const previousUnsubscribeUrl = normalizeStoredUnsubscribeUrl(
    row.unsubscribeUrl
  )
  const nextUnsubscribeUrl = normalizeStoredUnsubscribeUrl(
    detail.unsubscribe_url
  )
  const unsubscribeUrlChanged = previousUnsubscribeUrl !== nextUnsubscribeUrl

  let mailerEncrypted = row.optizmoMailerAccessKeyEncrypted
  let hasMailerKey = row.hasOptizmoMailerAccessKey
  let mailerKeyUpdated = false

  if (detail.optizmo_mailer_access_key) {
    let encryptionKey: string
    try {
      encryptionKey =
        deps.encryptionKey ??
        (deps.env.APP_ENCRYPTION_KEY?.trim()
          ? deps.env.APP_ENCRYPTION_KEY
          : readAppEncryptionKeyFromEnv())
    } catch (error) {
      const message =
        error instanceof AppEncryptionError
          ? error.message
          : "APP_ENCRYPTION_KEY is not configured"
      await failOfferRefresh(db, {
        offerId: parsedOfferId,
        message,
        now,
      })
      throw AppError.unavailable([{ path: "app_encryption_key", message }])
    }
    try {
      mailerEncrypted = encryptWithAppKey(
        detail.optizmo_mailer_access_key,
        encryptionKey
      )
      hasMailerKey = true
      mailerKeyUpdated = true
    } catch (error) {
      const message =
        error instanceof AppEncryptionError
          ? error.message
          : "Failed to encrypt Optizmo mailer access key"
      await failOfferRefresh(db, {
        offerId: parsedOfferId,
        message,
        now,
      })
      throw AppError.unavailable([{ path: "app_encryption_key", message }])
    }
  }

  const updated = await db.transaction(async (tx) => {
    const [next] = await tx
      .update(offer)
      .set({
        name: detail.name,
        externalRef: String(detail.network_offer_id),
        status: mapOfferStatus(detail.offer_status),
        approvedSubjectLines: detail.subject_lines,
        approvedFromLines: detail.from_lines,
        trackingLinks: buildTrackingLinks(detail),
        creatives: buildCreatives(detail),
        unsubscribeUrl: nextUnsubscribeUrl,
        suppressionFileUrl: detail.suppression_file_url,
        optizmoMailerAccessKeyEncrypted: mailerEncrypted,
        hasOptizmoMailerAccessKey: hasMailerKey,
        lastSyncedAt: now,
        updatedAt: now,
      })
      .where(eq(offer.id, parsedOfferId))
      .returning()

    if (!next) {
      throw AppError.internal()
    }

    await writeAudit(tx, {
      actor: auditActorFrom(deps.actor),
      action: "offer.refreshed",
      objectType: "offer",
      objectId: next.id,
      requestId: deps.actor?.requestId ?? null,
      before: {
        name: row.name,
        status: row.status,
        unsubscribe_url: previousUnsubscribeUrl,
        suppression_file_url: row.suppressionFileUrl,
        has_optizmo_mailer_access_key: row.hasOptizmoMailerAccessKey,
      },
      after: {
        name: next.name,
        status: next.status,
        unsubscribe_url: next.unsubscribeUrl,
        suppression_file_url: next.suppressionFileUrl,
        has_optizmo_mailer_access_key: next.hasOptizmoMailerAccessKey,
        unsubscribe_url_changed: unsubscribeUrlChanged,
      },
    })

    return next
  })

  if (unsubscribeUrlChanged) {
    await openAlert(db, {
      type: OFFER_UNSUBSCRIBE_URL_CHANGED_ALERT_TYPE,
      severity: "warning",
      dedupeKey: offerUnsubscribeUrlChangedDedupeKey(parsedOfferId),
      payload: {
        offer_id: parsedOfferId,
        everflow_offer_id: everflowOfferId,
        previous_unsubscribe_url: previousUnsubscribeUrl,
        unsubscribe_url: nextUnsubscribeUrl,
        message: "Offer unsubscribe URL changed on Everflow refresh",
      },
      now,
      refreshPayload: true,
    })
  }

  await closeAlert(db, {
    type: EVERFLOW_OFFER_REFRESH_FAILED_ALERT_TYPE,
    dedupeKey: everflowRefreshFailedDedupeKey(parsedOfferId),
    now,
  })

  if (mailerKeyUpdated && updated.hasOptizmoMailerAccessKey) {
    const enqueue =
      deps.enqueueOptizmoSync ??
      (deps.syncQueue
        ? (id: string) =>
            enqueueOptizmoSyncJob(deps.syncQueue!, {
              offerId: id,
              trigger: "manual",
              requestId: deps.actor?.requestId ?? undefined,
              now,
            })
        : null)
    if (enqueue) {
      try {
        await enqueue(updated.id)
      } catch (error) {
        logger.warn(
          {
            event: "optizmo.enqueue_after_refresh_failed",
            offer_id: updated.id,
            err: error,
          },
          "Failed to enqueue Optizmo sync after Everflow refresh"
        )
      }
    }
  }

  return {
    kind: "offer",
    offerId: updated.id,
    everflowOfferId,
    unsubscribeUrlChanged,
    row: updated,
  }
}

async function fanOutActiveOffers(
  deps: ProcessEverflowRefreshDeps
): Promise<Extract<EverflowRefreshResult, { kind: "fanout" }>> {
  if (!deps.syncQueue) {
    throwPermanent(deps, "Sync queue is required for everflow-refresh fan-out")
  }
  const rows = await deps.db
    .select({ id: offer.id })
    .from(offer)
    .where(and(eq(offer.status, "active"), isNotNull(offer.everflowOfferId)))

  let enqueued = 0
  for (const row of rows) {
    await enqueueEverflowRefreshJob(deps.syncQueue, {
      offerId: row.id,
      trigger: "scheduled",
      now: deps.now,
    })
    enqueued += 1
  }
  return { kind: "fanout", enqueued }
}

export async function processEverflowRefreshJob(
  data: EverflowRefreshJobData,
  deps: ProcessEverflowRefreshDeps
): Promise<EverflowRefreshResult> {
  const offerIdRaw = data.offer_id?.trim()
  if (!offerIdRaw) {
    return fanOutActiveOffers(deps)
  }

  const offerId = uuidSchema.parse(offerIdRaw)
  const trigger = data.trigger === "scheduled" ? "scheduled" : "manual"
  try {
    return await refreshOfferFromEverflow(offerId, {
      ...deps,
      trigger,
      actor: { type: "system", requestId: data.request_id ?? null },
    })
  } catch (error) {
    if (error instanceof AppError) {
      if (error.code === "not_found" || error.code === "validation_failed") {
        throwPermanent(deps, error.details[0]?.message ?? error.message)
      }
    }
    if (isPermanentFailure(error, deps)) {
      throw error
    }
    throw error
  }
}
