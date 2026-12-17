import type {
  OfferUnsubscribeMode,
  Recipient,
  SendCustomHeader,
} from "@workspace/db"
import {
  message,
  offer,
  recipient,
  send,
  sender,
  template,
  templateVersion,
} from "@workspace/db"
import type { Database, DatabaseTransaction } from "@workspace/db/client"
import { and, eq, inArray, sql } from "drizzle-orm"

import { closeAlert, openAlert, type CloseAlertResult } from "./alerts.js"
import type { MessageEnvironment } from "./compliance-tags.js"
import { extractMessageUnsubscribeOverrides } from "./message-unsubscribe-overrides.js"
import { runSendChecks, type SendCheckSkipReason } from "./send-checks.js"
import type { MergeData, TriggerEmailType } from "./trigger-email.js"

export const SES_ACCOUNT_PAUSED_ALERT_TYPE = "ses_account_paused"
export const SES_ACCOUNT_PAUSED_DEDUPE_KEY = "ses_account_paused"

const MISSING_ASSETS =
  "queued message is missing template, sender, or recipient"

type SendDb = Database | DatabaseTransaction

export type QueuedSendContext = {
  messageId: string
  sendId?: string | null
  recipient: Recipient
  emailType: TriggerEmailType
  offerId: string | null
  offerUnsubscribeMode?: OfferUnsubscribeMode
  offerOptizmoOneClick?: boolean
  customUnsubscribeUrl?: string | null
  categoryId: string
  subject: string
  bodySource: string
  fromName: string
  fromEmail: string
  replyTo: string | null
  mergeData?: MergeData
  unsubscribeUrl?: string
  postalAddress?: string
  customHeaders?: SendCustomHeader[]
  /** Persisted message classification. Absent only for in-memory fixtures. */
  environment?: MessageEnvironment
}

export type LoadQueuedSendResult =
  | { state: "missing" }
  | { state: "not_queued" }
  | { state: "unsendable"; messageId: string; failureReason: string }
  | { state: "queued"; context: QueuedSendContext }

export async function loadQueuedSend(
  db: SendDb,
  messageId: string
): Promise<LoadQueuedSendResult> {
  const [row] = await db
    .select()
    .from(message)
    .where(eq(message.id, messageId))
    .limit(1)

  if (!row) {
    return { state: "missing" }
  }
  if (row.status !== "queued") {
    return { state: "not_queued" }
  }

  const templateVersionId = row.templateVersionId
  const senderId = row.senderId
  if (!templateVersionId || !senderId) {
    return {
      state: "unsendable",
      messageId: row.id,
      failureReason: MISSING_ASSETS,
    }
  }

  const recipientRows = await db
    .select()
    .from(recipient)
    .where(eq(recipient.id, row.recipientId))
    .limit(1)
  const versionRows = await db
    .select({
      subject: templateVersion.subject,
      bodySource: templateVersion.bodySource,
      categoryId: template.categoryId,
    })
    .from(templateVersion)
    .innerJoin(template, eq(template.id, templateVersion.templateId))
    .where(eq(templateVersion.id, templateVersionId))
    .limit(1)
  const senderRows = await db
    .select({
      fromName: sender.fromName,
      fromEmail: sender.fromEmail,
      replyTo: sender.replyTo,
      postalAddress: sender.postalAddress,
    })
    .from(sender)
    .where(eq(sender.id, senderId))
    .limit(1)

  const recipientRow = recipientRows[0]
  const version = versionRows[0]
  const from = senderRows[0]
  if (!recipientRow || !version || !from) {
    return {
      state: "unsendable",
      messageId: row.id,
      failureReason: MISSING_ASSETS,
    }
  }

  let unsubscribeUrl: string | undefined
  let offerUnsubscribeMode: OfferUnsubscribeMode | undefined
  let offerOptizmoOneClick: boolean | undefined
  if (row.offerId) {
    const offerRows = await db
      .select({
        unsubscribeUrl: offer.unsubscribeUrl,
        unsubscribeMode: offer.unsubscribeMode,
        optizmoOneClick: offer.optizmoOneClick,
      })
      .from(offer)
      .where(eq(offer.id, row.offerId))
      .limit(1)
    unsubscribeUrl = readOptionalUrl(offerRows[0]?.unsubscribeUrl)
    offerUnsubscribeMode = offerRows[0]?.unsubscribeMode
    offerOptizmoOneClick = offerRows[0]?.optizmoOneClick
  }

  let customHeaders: SendCustomHeader[] | undefined
  let customUnsubscribeUrl: string | null = null
  if (row.sendId) {
    const sendRows = await db
      .select({
        customHeaders: send.customHeaders,
        unsubscribeMode: send.unsubscribeMode,
        customUnsubscribeUrl: send.customUnsubscribeUrl,
      })
      .from(send)
      .where(eq(send.id, row.sendId))
      .limit(1)
    const raw = sendRows[0]?.customHeaders
    if (Array.isArray(raw) && raw.length > 0) {
      customHeaders = raw
    }
    if (sendRows[0]?.unsubscribeMode) {
      offerUnsubscribeMode = sendRows[0].unsubscribeMode
    }
    customUnsubscribeUrl = sendRows[0]?.customUnsubscribeUrl ?? null
  }

  const { mergeData, overrides } = extractMessageUnsubscribeOverrides(
    readMergeData(row.mergeData)
  )
  if (overrides.unsubscribeMode) {
    offerUnsubscribeMode = overrides.unsubscribeMode
  }
  if (overrides.customUnsubscribeUrl) {
    customUnsubscribeUrl = overrides.customUnsubscribeUrl
  }

  const context: QueuedSendContext = {
    messageId: row.id,
    sendId: row.sendId,
    recipient: recipientRow,
    emailType: row.emailType,
    offerId: row.offerId,
    ...(offerUnsubscribeMode ? { offerUnsubscribeMode } : {}),
    ...(offerOptizmoOneClick !== undefined ? { offerOptizmoOneClick } : {}),
    ...(customUnsubscribeUrl ? { customUnsubscribeUrl } : {}),
    categoryId: version.categoryId,
    subject: version.subject,
    bodySource: version.bodySource,
    fromName: from.fromName,
    fromEmail: from.fromEmail,
    replyTo: from.replyTo,
    mergeData,
    postalAddress: readPostalAddress(from.postalAddress),
    environment: row.environment,
    ...(unsubscribeUrl ? { unsubscribeUrl } : {}),
    ...(customHeaders ? { customHeaders } : {}),
  }

  return { state: "queued", context }
}

function readMergeData(value: unknown): MergeData {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {}
  }
  const data: MergeData = {}
  for (const [key, entry] of Object.entries(value)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue
    }
    if (
      typeof entry === "string" ||
      typeof entry === "number" ||
      typeof entry === "boolean"
    ) {
      data[key] = entry
    }
  }
  return data
}

function readPostalAddress(value: string | null): string | undefined {
  const trimmed = value?.trim() ?? ""
  return trimmed === "" ? undefined : trimmed
}

function readOptionalUrl(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim() ?? ""
  return trimmed === "" ? undefined : trimmed
}

export async function skipQueuedMessageIfBlocked(
  db: SendDb,
  context: QueuedSendContext
): Promise<SendCheckSkipReason | null> {
  return db.transaction(async (tx) => {
    const reason = await runSendChecks(tx, {
      recipient: context.recipient,
      emailType: context.emailType,
      offerId: context.offerId,
      categoryId: context.categoryId,
      excludeMessageId: context.messageId,
      environment: context.environment,
    })
    if (!reason) {
      return null
    }
    await tx
      .update(message)
      .set({
        status: "skipped",
        skipReason: reason,
        updatedAt: new Date(),
      })
      .where(
        and(eq(message.id, context.messageId), eq(message.status, "queued"))
      )
    return reason
  })
}

const OPEN_SEND_STATUSES = ["queued", "sending"] as const

/**
 * Commits `queued` -> `sending` before the provider call. A crash after SES
 * accepts the message leaves this claim in place, so a retry does not send again.
 */
export async function claimQueuedMessage(
  db: Database,
  messageId: string
): Promise<boolean> {
  const claimed = await db
    .update(message)
    .set({
      status: "sending",
      updatedAt: new Date(),
    })
    .where(and(eq(message.id, messageId), eq(message.status, "queued")))
    .returning({ id: message.id })
  return claimed.length === 1
}

/** Puts a claimed row back to `queued` when the provider did not accept it. */
export async function releaseQueuedClaim(
  db: Database,
  messageId: string
): Promise<void> {
  await db
    .update(message)
    .set({
      status: "queued",
      updatedAt: new Date(),
    })
    .where(and(eq(message.id, messageId), eq(message.status, "sending")))
}

export async function markMessageSent(
  db: SendDb,
  messageId: string,
  sesMessageId: string,
  sentAt: Date
): Promise<void> {
  await db
    .update(message)
    .set({
      status: "sent",
      sesMessageId,
      sentAt,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(message.id, messageId),
        inArray(message.status, OPEN_SEND_STATUSES)
      )
    )
}

export async function markMessageFailed(
  db: SendDb,
  messageId: string,
  failureReason: string
): Promise<void> {
  await db
    .update(message)
    .set({
      status: "failed",
      failureReason,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(message.id, messageId),
        inArray(message.status, OPEN_SEND_STATUSES)
      )
    )
}

/**
 * One database connection for the send. A second worker blocks until this
 * transaction commits, then sees the updated status. JavaScript failures are
 * rethrown after commit so a `failed` or `skipped` write is kept.
 */
export async function runSendEmailExclusive(
  db: Database,
  messageId: string,
  work: (tx: DatabaseTransaction) => Promise<void>
): Promise<void> {
  let failure: unknown
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${messageId}::text))`
    )
    try {
      await work(tx)
    } catch (error) {
      failure = error
    }
  })
  if (failure) {
    throw failure
  }
}

export async function openSesAccountPausedAlert(db: SendDb): Promise<void> {
  await openAlert(db, {
    type: SES_ACCOUNT_PAUSED_ALERT_TYPE,
    severity: "critical",
    dedupeKey: SES_ACCOUNT_PAUSED_DEDUPE_KEY,
    payload: { provider: "ses" },
  })
}

export async function closeSesAccountPausedAlert(
  db: SendDb,
  now?: Date
): Promise<CloseAlertResult> {
  return closeAlert(db, {
    type: SES_ACCOUNT_PAUSED_ALERT_TYPE,
    dedupeKey: SES_ACCOUNT_PAUSED_DEDUPE_KEY,
    now,
  })
}
