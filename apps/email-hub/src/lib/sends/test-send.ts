import { eq } from "drizzle-orm"

import { templateVersion } from "@workspace/db"
import { getDb } from "@workspace/db/client"
import {
  AppError,
  emailSchema,
  isSendTestRecipientEmail,
} from "@workspace/shared"

import { PREVIEW_SAMPLE_MERGE } from "@/lib/templates/preview"
import {
  sendTemplateTest,
  type TestSendTemplateResult,
} from "@/lib/templates/test-send"
import type { TemplateActor } from "@/lib/templates/service"

export type SendFormTestSendInput = {
  templateVersionId: string
  offerId: string | null
  senderId?: string | null
  unsubscribeMode?: "optizmo" | "custom"
  customUnsubscribeUrl?: string | null
  emails: string[]
}

export type SendFormTestSendResult = {
  results: Array<{
    email: string
    message_id: string
    status: "queued"
    environment: "test"
  }>
}

export async function sendFormTestSend(
  input: SendFormTestSendInput,
  actor: TemplateActor
): Promise<SendFormTestSendResult> {
  if (input.emails.length === 0) {
    throw AppError.validationFailed([
      { path: "emails", message: "Select at least one test recipient" },
    ])
  }

  const normalized: string[] = []
  const seen = new Set<string>()
  for (const [index, raw] of input.emails.entries()) {
    const parsed = emailSchema.safeParse(raw)
    if (!parsed.success) {
      throw AppError.validationFailed([
        { path: `emails.${index}`, message: "Invalid email" },
      ])
    }
    const email = parsed.data
    if (!isSendTestRecipientEmail(email)) {
      throw AppError.validationFailed([
        {
          path: `emails.${index}`,
          message: "Email is not an allowed test recipient",
        },
      ])
    }
    if (seen.has(email)) {
      continue
    }
    seen.add(email)
    normalized.push(email)
  }

  const db = getDb()
  const [version] = await db
    .select({
      id: templateVersion.id,
      templateId: templateVersion.templateId,
    })
    .from(templateVersion)
    .where(eq(templateVersion.id, input.templateVersionId))
    .limit(1)

  if (!version) {
    throw AppError.notFound([
      {
        path: "template_version_id",
        message: "Template version not found",
      },
    ])
  }

  const results: SendFormTestSendResult["results"] = []
  const mergeData = { ...PREVIEW_SAMPLE_MERGE }
  for (const email of normalized) {
    const queued: TestSendTemplateResult = await sendTemplateTest(
      {
        templateId: version.templateId,
        versionId: version.id,
        offerId: input.offerId,
        senderId: input.senderId ?? null,
        unsubscribeMode: input.unsubscribeMode,
        customUnsubscribeUrl: input.customUnsubscribeUrl ?? null,
        mergeData,
        email,
        persistRecipient: false,
      },
      actor
    )
    results.push({
      email,
      message_id: queued.message_id,
      status: queued.status,
      environment: queued.environment,
    })
  }

  return { results }
}
