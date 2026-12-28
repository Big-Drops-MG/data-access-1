import {
  SESv2Client,
  SendEmailCommand,
  type SendEmailCommandOutput,
} from "@aws-sdk/client-sesv2"
import { getContextLogger, maskEmail } from "@workspace/logger"
import nodemailer from "nodemailer"
import type { SendMailOptions } from "nodemailer"

export const LIST_UNSUBSCRIBE_HEADER = "List-Unsubscribe"
export const LIST_UNSUBSCRIBE_POST_HEADER = "List-Unsubscribe-Post"
export const LIST_UNSUBSCRIBE_POST = "List-Unsubscribe=One-Click"
export const FEEDBACK_ID_HEADER = "Feedback-ID"
export const EH_ID_HEADER = "X-EH-ID"

export type RenderedMessage = {
  from: string
  to: string
  replyTo?: string
  subject: string
  html: string
  text: string
  /** Footer / body unsubscribe link. */
  unsubscribeUrl?: string
  /** List-Unsubscribe header URL; defaults to `unsubscribeUrl`. */
  listUnsubscribeUrl?: string
  /**
   * When true (default if a list-unsubscribe URL is set), also set
   * List-Unsubscribe-Post. Engagement / Everflow URLs pass false.
   */
  oneClickUnsubscribe?: boolean
  /**
   * Google Postmaster Feedback-ID value for campaign-level FBL rates.
   * Format: colon-separated identifiers (no spaces).
   */
  feedbackId?: string
  ehId?: string
  customHeaders?: { name: string; value: string }[]
}

export type SendResult = {
  providerMessageId: string
}

export interface MailTransport {
  send(message: RenderedMessage): Promise<SendResult>
}

export class MailTransportError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = "MailTransportError"
  }
}

export type SesEmailClient = {
  send(command: SendEmailCommand): Promise<SendEmailCommandOutput>
}

export type SmtpSender = {
  sendMail(options: SendMailOptions): Promise<{ messageId: string }>
}

export type MailTransportSettings = {
  MAIL_TRANSPORT: "smtp" | "ses"
  SMTP_HOST?: string
  SMTP_PORT?: string
  SES_REGION?: string
  SES_CONFIGURATION_SET?: string
}

export type MailTransportOverrides = {
  sesClient?: SesEmailClient
  smtpSender?: SmtpSender
}

export function createMailTransport(
  settings: MailTransportSettings,
  overrides: MailTransportOverrides = {}
): MailTransport {
  if (settings.MAIL_TRANSPORT === "ses") {
    return createSesTransport({
      region: settings.SES_REGION ?? "",
      configurationSet: settings.SES_CONFIGURATION_SET,
      client: overrides.sesClient,
    })
  }

  if (settings.MAIL_TRANSPORT !== "smtp") {
    throw new MailTransportError("MAIL_TRANSPORT must be smtp or ses")
  }

  const host = settings.SMTP_HOST?.trim() ?? ""
  const port = settings.SMTP_PORT?.trim() ?? ""
  if (host === "" || port === "") {
    throw new MailTransportError(
      "SMTP_HOST and SMTP_PORT are required when MAIL_TRANSPORT=smtp"
    )
  }

  return createSmtpTransport({
    host,
    port: parseSmtpPort(settings.SMTP_PORT),
    sender: overrides.smtpSender,
  })
}

export function createSesTransport(options: {
  region: string
  configurationSet?: string
  client?: SesEmailClient
}): MailTransport {
  const region = options.region.trim()
  if (region === "") {
    throw new MailTransportError(
      "SES_REGION is required when MAIL_TRANSPORT=ses"
    )
  }
  const configurationSet = options.configurationSet?.trim() || undefined
  const client = options.client ?? defaultSesClient(region)

  return {
    send: (message) =>
      loggedSend("ses", message, () =>
        providerResult("SES", async () => {
          const replyTo = prepareMessage(message)
          // SES builds and signs its own Feedback-ID using these two tags.
          const headers = mailHeaders(message).filter(
            (header) => header.Name.toLowerCase() !== "feedback-id"
          )
          const feedbackTags = message.feedbackId
            ?.split(":")
            .slice(0, 2)
            .map((value, index) => ({
              Name: index === 0 ? "ses:feedback-id-a" : "ses:feedback-id-b",
              Value: value.trim(),
            }))
            .filter((tag) => tag.Value !== "")
          const output = await client.send(
            new SendEmailCommand({
              FromEmailAddress: message.from,
              Destination: { ToAddresses: [message.to] },
              ...(feedbackTags?.length ? { EmailTags: feedbackTags } : {}),
              ...(replyTo ? { ReplyToAddresses: [replyTo] } : {}),
              ...(configurationSet
                ? { ConfigurationSetName: configurationSet }
                : {}),
              Content: {
                Simple: {
                  Subject: { Data: message.subject, Charset: "UTF-8" },
                  Body: {
                    Html: { Data: message.html, Charset: "UTF-8" },
                    Text: { Data: message.text, Charset: "UTF-8" },
                  },
                  ...(headers.length > 0 ? { Headers: headers } : {}),
                },
              },
            })
          )
          return output.MessageId ?? ""
        })
      ),
  }
}

export function createSmtpTransport(options: {
  host: string
  port: number
  sender?: SmtpSender
}): MailTransport {
  const host = options.host.trim()
  if (host === "" || !Number.isInteger(options.port) || options.port <= 0) {
    throw new MailTransportError(
      "SMTP_HOST and SMTP_PORT are required when MAIL_TRANSPORT=smtp"
    )
  }
  const sender = options.sender ?? defaultSmtpSender(host, options.port)

  return {
    send: (message) =>
      loggedSend("smtp", message, () =>
        providerResult("SMTP", async () => {
          const replyTo = prepareMessage(message)
          const headers = smtpMailHeaders(message)
          const info = await sender.sendMail({
            from: message.from,
            to: message.to,
            ...(replyTo ? { replyTo } : {}),
            subject: message.subject,
            html: message.html,
            text: message.text,
            ...(headers ? { headers } : {}),
          })
          return info.messageId
        })
      ),
  }
}

async function loggedSend(
  transport: "ses" | "smtp",
  message: RenderedMessage,
  send: () => Promise<SendResult>
): Promise<SendResult> {
  const logger = getContextLogger()
  const recipient = maskEmail(message.to)
  logger.info(
    { event: "mail.transport.called", transport, recipient },
    "Mail transport called"
  )
  try {
    const result = await send()
    logger.info(
      {
        event: "mail.transport.accepted",
        transport,
        recipient,
        provider_message_id: result.providerMessageId,
      },
      "Mail transport accepted"
    )
    return result
  } catch (error) {
    logger.error(
      {
        event: "mail.transport.rejected",
        transport,
        recipient,
        err: error,
      },
      "Mail transport rejected"
    )
    throw error
  }
}

function mailHeaders(
  message: Pick<
    RenderedMessage,
    | "unsubscribeUrl"
    | "listUnsubscribeUrl"
    | "oneClickUnsubscribe"
    | "feedbackId"
    | "ehId"
    | "customHeaders"
  >
): { Name: string; Value: string }[] {
  const headers: { Name: string; Value: string }[] = []
  const seen = new Set<string>()
  const push = (name: string, value: string) => {
    const key = name.toLowerCase()
    if (seen.has(key)) {
      return
    }
    seen.add(key)
    headers.push({ Name: name, Value: value })
  }
  const feedbackId = message.feedbackId?.trim() ?? ""
  if (feedbackId !== "") {
    push(FEEDBACK_ID_HEADER, feedbackId)
  }
  const ehId = message.ehId?.trim() ?? ""
  if (ehId !== "") {
    push(EH_ID_HEADER, ehId)
  }
  const url =
    message.listUnsubscribeUrl?.trim() || message.unsubscribeUrl?.trim() || ""
  if (url !== "") {
    const value = url.startsWith("<") ? url : `<${url}>`
    push(LIST_UNSUBSCRIBE_HEADER, value)
    if (message.oneClickUnsubscribe !== false) {
      push(LIST_UNSUBSCRIBE_POST_HEADER, LIST_UNSUBSCRIBE_POST)
    }
  }
  for (const header of message.customHeaders ?? []) {
    const name = header.name.trim()
    const value = header.value.trim()
    if (name !== "" && value !== "") {
      push(name, value)
    }
  }
  return headers
}

function smtpMailHeaders(
  message: Pick<
    RenderedMessage,
    | "unsubscribeUrl"
    | "listUnsubscribeUrl"
    | "oneClickUnsubscribe"
    | "feedbackId"
    | "ehId"
    | "customHeaders"
  >
): Record<string, string> | undefined {
  const headers = mailHeaders(message)
  if (headers.length === 0) {
    return undefined
  }
  return Object.fromEntries(
    headers.map((header) => [header.Name, header.Value])
  )
}

function prepareMessage(message: RenderedMessage): string | undefined {
  if (
    message.from.trim() === "" ||
    message.to.trim() === "" ||
    message.subject.trim() === ""
  ) {
    throw new MailTransportError("from, to, and subject are required")
  }
  if (message.html.trim() === "" || message.text.trim() === "") {
    throw new MailTransportError("html and text bodies are required")
  }
  const replyTo = message.replyTo?.trim()
  return replyTo ? replyTo : undefined
}

async function providerResult(
  label: "SES" | "SMTP",
  send: () => Promise<string>
): Promise<SendResult> {
  try {
    const providerMessageId = (await send()).trim()
    if (providerMessageId === "") {
      throw new MailTransportError(`${label} send did not return a message id`)
    }
    return { providerMessageId }
  } catch (error) {
    if (error instanceof MailTransportError) {
      throw error
    }
    throw new MailTransportError(`${label} send failed`, { cause: error })
  }
}

function parseSmtpPort(value: string | undefined): number {
  const port = value?.trim() ?? ""
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) {
    throw new MailTransportError("SMTP_PORT must be an integer from 1 to 65535")
  }
  return Number(port)
}

function defaultSesClient(region: string): SesEmailClient {
  const client = new SESv2Client({ region })
  return { send: (command) => client.send(command) }
}

function defaultSmtpSender(host: string, port: number): SmtpSender {
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: false,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  })
  return { sendMail: (mail) => transport.sendMail(mail) }
}
