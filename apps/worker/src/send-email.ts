import { MailTransportError, type MailTransport } from "@workspace/emails"
import {
  TemplateRenderError,
  renderEmailTemplate,
} from "@workspace/emails/render"
import { getContextLogger } from "@workspace/logger"
import {
  applyRenderedComplianceMergeData,
  attachUnsubscribeTokenToUrl,
  buildOfferUnsubscribeUrl,
  buildUnsubscribeUrl,
  isTransactionalEmailType,
  rewriteTemplateAssetUrlsInSource,
  sesSendRatePerSecond,
  UnsubscribeTokenError,
  unsubscribeTokenFromHubUrl,
  uuidSchema,
  type LoadQueuedSendResult,
  type QueuedSendContext,
  type SendCheckSkipReason,
  type SendEmailJobData,
} from "@workspace/shared"
import { UnrecoverableError } from "bullmq"

export type { LoadQueuedSendResult, QueuedSendContext } from "@workspace/shared"

export const SEND_EMAIL_WORKER_CONCURRENCY = 10

const LIMITER_DURATION_MS = 1_000
const FAILURE_REASON_MAX = 500

const LOCAL_ERROR_NAMES = new Set(["Error", "MailTransportError"])

const PAUSED_NAMES = new Set([
  "AccountSendingPausedException",
  "SendingPausedException",
  "AccountSuspendedException",
])

const THROTTLE_NAMES = new Set([
  "ThrottlingException",
  "TooManyRequestsException",
  "LimitExceededException",
])

export class SendingSafetyBlockedError extends Error {
  constructor() {
    super("send-email blocked by SES sending safety")
    this.name = "SendingSafetyBlockedError"
  }
}

export type SendEmailJobDeps = {
  load: (messageId: string) => Promise<LoadQueuedSendResult>
  skipIfSendChecksFail: (
    context: QueuedSendContext
  ) => Promise<SendCheckSkipReason | null>
  markSent: (
    messageId: string,
    sesMessageId: string,
    sentAt: Date
  ) => Promise<void>
  markFailed: (messageId: string, failureReason: string) => Promise<void>
  claim: (messageId: string) => Promise<boolean>
  releaseClaim: (messageId: string) => Promise<void>
  transport: MailTransport
  pauseQueue: () => Promise<void>
  openAccountPausedAlert: () => Promise<void>
  openMissingOptizmoUrlAlert?: (offerId: string) => Promise<void>
  sendingBlocked?: () => Promise<boolean>
  compliance?: {
    origin?: string
    secret?: string
  }
}

type DescribedFailure = {
  name: string
  statusCode?: number
  message: string
  localTransport: boolean
}

export type SendFailureKind = "retry" | "rejected" | "account_paused"

export function sendEmailWorkerOptions(env: {
  MAIL_TRANSPORT: "smtp" | "ses"
  SES_MAX_SEND_RATE?: string
}): {
  concurrency: number
  limiter?: { max: number; duration: number }
} {
  const rate = sesSendRatePerSecond(env)
  if (rate === undefined) {
    return { concurrency: SEND_EMAIL_WORKER_CONCURRENCY }
  }
  return {
    concurrency: SEND_EMAIL_WORKER_CONCURRENCY,
    limiter: { max: rate, duration: LIMITER_DURATION_MS },
  }
}

export async function renderQueuedEmail(
  context: QueuedSendContext,
  compliance?: { origin?: string; secret?: string }
): Promise<{
  from: string
  to: string
  replyTo?: string
  subject: string
  html: string
  text: string
  unsubscribeUrl?: string
  listUnsubscribeUrl?: string
  oneClickUnsubscribe?: boolean
  feedbackId: string
  ehId: string
  customHeaders?: { name: string; value: string }[]
}> {
  const replyTo = context.replyTo?.trim() ?? ""
  const campaign = context.sendId
    ? `send-${context.sendId}`
    : context.offerId
      ? `offer-${context.offerId}`
      : `category-${context.categoryId}`
  const stream = `${context.environment ?? "production"}-${context.emailType}`
  const links = unsubscribeLinksFor(context, compliance)
  const postalAddress = context.postalAddress ?? ""
  const rendered = await renderEmailTemplate({
    source: rewriteTemplateAssetUrlsInSource(context.bodySource),
    subject: context.subject,
    mergeData: applyRenderedComplianceMergeData(context.mergeData, {
      unsubscribeUrl: links.footerUrl,
      postalAddress,
    }),
    unsubscribeUrl: links.footerUrl,
    postalAddress,
  })
  return {
    from: formatFromAddress(context.fromName, context.fromEmail),
    to: context.recipient.email,
    ...(replyTo === "" ? {} : { replyTo }),
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    unsubscribeUrl: rendered.unsubscribeUrl,
    listUnsubscribeUrl: links.listUnsubscribeUrl,
    oneClickUnsubscribe: links.oneClickUnsubscribe,
    feedbackId: `${campaign}:${stream}:emailhub`,
    ehId: context.messageId,
    ...(context.customHeaders && context.customHeaders.length > 0
      ? { customHeaders: context.customHeaders }
      : {}),
  }
}

export function classifySendFailure(error: unknown): SendFailureKind {
  if (error instanceof SendingSafetyBlockedError) {
    return "retry"
  }
  if (hasTemplateRenderError(error)) {
    return "rejected"
  }
  const described = describeSendFailure(error)
  if (PAUSED_NAMES.has(described.name)) {
    return "account_paused"
  }
  if (isThrottled(described)) {
    return "retry"
  }
  if (
    described.localTransport ||
    described.name === "MessageRejected" ||
    described.name.includes("Rejected") ||
    (described.statusCode !== undefined &&
      described.statusCode >= 400 &&
      described.statusCode < 500)
  ) {
    return "rejected"
  }
  return "retry"
}

export function sendFailureReason(error: unknown): string {
  const described = describeSendFailure(error)
  const text =
    described.name === "Error"
      ? described.message
      : `${described.name}: ${described.message}`
  const trimmed = text.trim()
  const reason = trimmed === "" ? "send failed" : trimmed
  return reason.slice(0, FAILURE_REASON_MAX)
}

export async function processSendEmailJob(
  data: SendEmailJobData,
  deps: SendEmailJobDeps
): Promise<void> {
  const parsedId = uuidSchema.safeParse(data.message_id)
  if (!parsedId.success) {
    throw new UnrecoverableError("send-email job message_id is invalid")
  }

  const messageId = parsedId.data
  const loaded = await deps.load(messageId)
  if (loaded.state === "missing") {
    throw new UnrecoverableError(
      `send-email message ${messageId} does not exist`
    )
  }
  if (loaded.state === "not_queued") {
    return
  }
  if (loaded.state === "unsendable") {
    await deps.markFailed(loaded.messageId, loaded.failureReason)
    throw new UnrecoverableError(loaded.failureReason)
  }

  const skipReason = await deps.skipIfSendChecksFail(loaded.context)
  if (skipReason) {
    if (
      skipReason === "missing_unsubscribe_url" &&
      loaded.context.offerId &&
      deps.openMissingOptizmoUrlAlert
    ) {
      await deps.openMissingOptizmoUrlAlert(loaded.context.offerId)
    }
    return
  }

  if (await sendingIsBlocked(deps)) {
    getContextLogger().warn(
      { event: "message.send_blocked", message_id: messageId },
      "Send blocked by SES sending safety"
    )
    throw new SendingSafetyBlockedError()
  }

  const environment =
    loaded.context.environment ?? data.environment ?? "production"
  getContextLogger().info(
    {
      event: "message.send",
      message_id: messageId,
      environment,
    },
    "Send email"
  )

  const claimed = await deps.claim(messageId)
  if (!claimed) {
    return
  }

  let acceptedId: string | undefined
  try {
    const rendered = await renderQueuedEmail(loaded.context, deps.compliance)
    if (await sendingIsBlocked(deps)) {
      await deps.releaseClaim(messageId)
      throw new SendingSafetyBlockedError()
    }
    const result = await deps.transport.send(rendered)
    const providerMessageId = result.providerMessageId.trim()
    if (providerMessageId === "") {
      throw new MailTransportError("send did not return a message id")
    }
    acceptedId = providerMessageId
    await deps.markSent(messageId, acceptedId, new Date())
  } catch (error) {
    if (acceptedId !== undefined) {
      throw error
    }
    const kind = classifySendFailure(error)
    if (kind === "retry" || kind === "account_paused") {
      await deps.releaseClaim(messageId)
    }
    if (kind === "retry") {
      throw error
    }
    if (kind === "account_paused") {
      await deps.pauseQueue()
      await deps.openAccountPausedAlert()
      throw error
    }
    const reason = sendFailureReason(error)
    await deps.markFailed(messageId, reason)
    throw new UnrecoverableError(reason)
  }
}

async function sendingIsBlocked(deps: SendEmailJobDeps): Promise<boolean> {
  if (!deps.sendingBlocked) {
    return false
  }
  try {
    return await deps.sendingBlocked()
  } catch (error) {
    getContextLogger().warn(
      {
        event: "message.send_safety_unreadable",
        error_name: error instanceof Error ? error.name : "Error",
      },
      "SES sending safety state could not be read"
    )
    return true
  }
}

function isThrottled(described: DescribedFailure): boolean {
  if (described.statusCode === 429) {
    return true
  }
  if (described.statusCode !== undefined && described.statusCode >= 500) {
    return true
  }
  return (
    THROTTLE_NAMES.has(described.name) || described.name.includes("Throttl")
  )
}

function describeSendFailure(error: unknown): DescribedFailure {
  let name = "Error"
  let statusCode: number | undefined
  let message = "send failed"
  let localTransport = false
  const seen = new Set<unknown>()
  let current: unknown = error

  while (
    typeof current === "object" &&
    current !== null &&
    !seen.has(current)
  ) {
    seen.add(current)
    if (current instanceof MailTransportError && current.cause === undefined) {
      localTransport = true
    }
    if (current instanceof Error && current.message.trim() !== "") {
      message = current.message
    }
    if (
      "name" in current &&
      typeof current.name === "string" &&
      !LOCAL_ERROR_NAMES.has(current.name)
    ) {
      name = current.name
    }
    const status = readStatusCode(current)
    if (status !== undefined) {
      statusCode = status
    }
    current = "cause" in current ? current.cause : undefined
  }

  return { name, statusCode, message, localTransport }
}

function readStatusCode(value: object): number | undefined {
  if (!("$metadata" in value)) {
    return undefined
  }
  const metadata = value.$metadata
  if (typeof metadata !== "object" || metadata === null) {
    return undefined
  }
  if (!("httpStatusCode" in metadata)) {
    return undefined
  }
  return typeof metadata.httpStatusCode === "number"
    ? metadata.httpStatusCode
    : undefined
}

function unsubscribeLinksFor(
  context: QueuedSendContext,
  compliance?: { origin?: string; secret?: string }
): {
  footerUrl: string
  listUnsubscribeUrl: string
  oneClickUnsubscribe: boolean
} {
  const provided = context.unsubscribeUrl?.trim() ?? ""
  const mode =
    context.offerUnsubscribeMode ??
    (provided !== ""
      ? "optizmo"
      : isTransactionalEmailType(context.emailType)
        ? "custom"
        : "optizmo")

  if (mode === "optizmo") {
    if (provided === "") {
      throw new TemplateRenderError(
        "compliance",
        "Offer Optizmo unsubscribe URL is missing"
      )
    }
    return {
      footerUrl: provided,
      listUnsubscribeUrl: provided,
      oneClickUnsubscribe: true,
    }
  }

  try {
    const hub = mintHubUnsubscribeLinks(context, compliance)
    const customUrl = context.customUnsubscribeUrl?.trim() ?? ""
    if (customUrl !== "") {
      return {
        footerUrl: attachUnsubscribeTokenToUrl(customUrl, hub.token),
        listUnsubscribeUrl: hub.listUnsubscribeUrl,
        oneClickUnsubscribe: true,
      }
    }
    return {
      footerUrl: hub.footerUrl,
      listUnsubscribeUrl: hub.listUnsubscribeUrl,
      oneClickUnsubscribe: true,
    }
  } catch (error) {
    if (error instanceof UnsubscribeTokenError) {
      throw new TemplateRenderError("compliance", error.message)
    }
    throw error
  }
}

function mintHubUnsubscribeLinks(
  context: QueuedSendContext,
  compliance?: { origin?: string; secret?: string }
): { token: string; footerUrl: string; listUnsubscribeUrl: string } {
  const footerUrl = context.offerId
    ? buildOfferUnsubscribeUrl({
        origin: compliance?.origin,
        secret: compliance?.secret,
        recipientId: context.recipient.id,
        offerId: context.offerId,
        sendId: context.sendId ?? null,
        path: "unsubscribe",
      })
    : buildUnsubscribeUrl({
        origin: compliance?.origin,
        secret: compliance?.secret,
        messageId: context.messageId,
        path: "unsubscribe",
      })
  const listUnsubscribeUrl = context.offerId
    ? buildOfferUnsubscribeUrl({
        origin: compliance?.origin,
        secret: compliance?.secret,
        recipientId: context.recipient.id,
        offerId: context.offerId,
        sendId: context.sendId ?? null,
        path: "api/u",
      })
    : buildUnsubscribeUrl({
        origin: compliance?.origin,
        secret: compliance?.secret,
        messageId: context.messageId,
        path: "api/u",
      })
  return {
    token: unsubscribeTokenFromHubUrl(listUnsubscribeUrl),
    footerUrl,
    listUnsubscribeUrl,
  }
}

function hasTemplateRenderError(error: unknown): boolean {
  const seen = new Set<unknown>()
  let current: unknown = error
  while (
    typeof current === "object" &&
    current !== null &&
    !seen.has(current)
  ) {
    seen.add(current)
    if (current instanceof TemplateRenderError) {
      return true
    }
    current = "cause" in current ? current.cause : undefined
  }
  return false
}

function formatFromAddress(name: string, email: string): string {
  const address = email.trim()
  const display = name.trim()
  if (display === "") {
    return address
  }
  const escaped = display.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
  return `"${escaped}" <${address}>`
}
