import { eq } from "drizzle-orm"
import { simpleParser, type ParsedMail } from "mailparser"

import { fblComplaints, fblMessages } from "@workspace/db"
import type { Database } from "@workspace/db/client"
import { getContextLogger } from "@workspace/logger"
import {
  suppressByEhId,
  type FblParseJobData,
  type SuppressByEhIdResult,
} from "@workspace/shared"

const ERROR_MAX_LENGTH = 500

export type FblParseDeps = {
  db: Database
  suppress?: (ehId: string, reason: string) => Promise<SuppressByEhIdResult>
}

export type FblParseResult =
  | { outcome: "missing" }
  | { outcome: "inbox"; messageId: string }
  | {
      outcome: "complaint"
      messageId: string
      ehId: string | null
      dkimDomain: string | null
      suppressed: boolean
    }

export function parseFeedbackFields(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":")
    if (i > 0) {
      out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim()
    }
  }
  return out
}

function isFeedbackReport(parsed: ParsedMail): boolean {
  const ct = parsed.headers.get("content-type") as
    { value?: string; params?: Record<string, string> } | undefined

  const value = ct?.value?.toLowerCase() ?? ""
  const reportType = ct?.params?.["report-type"]?.toLowerCase() ?? ""
  return value === "multipart/report" && reportType === "feedback-report"
}

function isVerifiedYahooAbuse(
  parsed: ParsedMail,
  feedbackType?: string
): boolean {
  if (feedbackType?.toLowerCase() !== "abuse") return false
  const from = parsed.from?.value
  if (
    from?.length !== 1 ||
    from[0]?.address?.toLowerCase() !== "feedback@arf.mail.yahoo.com"
  ) {
    return false
  }
  // Only trust the first result prepended by the receiving Cloudflare MX.
  const first = parsed.headerLines.find(
    (field) => field.key === "authentication-results"
  )
  const result = first?.line.replace(/\r?\n[ \t]+/g, " ") ?? ""
  if (!/^authentication-results:\s*mx\.cloudflare\.net\s*;/i.test(result))
    return false
  return /;\s*dmarc=pass\s+header\.from=arf\.mail\.yahoo\.com\s*(?:;|$)/i.test(
    result
  )
}

function extractDkimDomain(orig: ParsedMail): string | null {
  const domains = orig.headerLines
    .filter((h) => h.key.toLowerCase() === "dkim-signature")
    .map((h) => /\bd=([^;\s]+)/i.exec(h.line)?.[1]?.trim().toLowerCase())
    .filter((d): d is string => Boolean(d))

  if (domains.length === 0) {
    return null
  }
  return domains.find((d) => d !== "amazonses.com") ?? domains[0] ?? null
}

function extractHeaderValue(orig: ParsedMail, key: string): string | null {
  const target = key.toLowerCase()
  const line = orig.headerLines.find(
    (h) => h.key.toLowerCase() === target
  )?.line
  if (!line) {
    return null
  }
  const value = line.split(":").slice(1).join(":").trim()
  return value.length > 0 ? value : null
}

export async function processFblParseJob(
  data: FblParseJobData,
  deps: FblParseDeps
): Promise<FblParseResult> {
  const logger = getContextLogger()
  const msg = await deps.db.query.fblMessages.findFirst({
    where: eq(fblMessages.id, data.id),
  })
  if (!msg) {
    return { outcome: "missing" }
  }

  try {
    const parsed = await simpleParser(Buffer.from(msg.raw, "latin1"))

    if (!isFeedbackReport(parsed)) {
      await deps.db
        .update(fblMessages)
        .set({
          kind: "inbox",
          fromAddr: parsed.from?.text ?? null,
          subject: parsed.subject ?? null,
          html:
            typeof parsed.html === "string" && parsed.html.length > 0
              ? parsed.html
              : null,
          text: parsed.text ?? null,
          error: null,
        })
        .where(eq(fblMessages.id, msg.id))

      logger.info(
        { event: "fbl.parse.inbox", message_id: msg.id },
        "FBL message classified as inbox"
      )
      return { outcome: "inbox", messageId: msg.id }
    }

    const fr = parsed.attachments.find(
      (a) => a.contentType.toLowerCase() === "message/feedback-report"
    )
    const orig = parsed.attachments.find((a) => {
      const ct = a.contentType.toLowerCase()
      return ct === "message/rfc822" || ct === "text/rfc822-headers"
    })
    if (!fr || !orig) {
      throw new Error("ARF parts missing")
    }

    const report = parseFeedbackFields(fr.content.toString("utf8"))
    const o = await simpleParser(orig.content)
    const ehId = extractHeaderValue(o, "x-eh-id")
    const dkimDomain = extractDkimDomain(o)

    const suppress =
      deps.suppress ??
      ((id: string, reason: string) => suppressByEhId(deps.db, id, reason))

    let suppressed = false
    if (ehId && isVerifiedYahooAbuse(parsed, report["feedback-type"])) {
      const suppressionResult = await suppress(ehId, "yahoo-complaint")
      suppressed = suppressionResult.suppressed
    }

    const existingComplaint = await deps.db.query.fblComplaints.findFirst({
      where: eq(fblComplaints.messageId, msg.id),
    })

    if (!existingComplaint) {
      await deps.db.insert(fblComplaints).values({
        messageId: msg.id,
        feedbackType: report["feedback-type"] ?? null,
        arrivalDate: report["arrival-date"] ?? null,
        sourceIp: report["source-ip"] ?? null,
        reportedDomain: report["reported-domain"] ?? null,
        dkimDomain,
        originalMessageId: o.messageId ?? null,
        ehId,
        suppressedAt: suppressed ? new Date() : null,
      })
    }

    await deps.db
      .update(fblMessages)
      .set({
        kind: "complaint",
        fromAddr: parsed.from?.text ?? null,
        subject: parsed.subject ?? null,
        error: null,
      })
      .where(eq(fblMessages.id, msg.id))

    logger.info(
      {
        event: "fbl.parse.complaint",
        message_id: msg.id,
        eh_id: ehId,
        dkim_domain: dkimDomain,
        suppressed,
      },
      "FBL message classified as complaint"
    )

    return {
      outcome: "complaint",
      messageId: msg.id,
      ehId,
      dkimDomain,
      suppressed,
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    await deps.db
      .update(fblMessages)
      .set({ error: detail.slice(0, ERROR_MAX_LENGTH) })
      .where(eq(fblMessages.id, msg.id))
    throw error
  }
}
