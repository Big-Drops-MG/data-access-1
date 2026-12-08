import { eq } from "drizzle-orm"

import { sender } from "@workspace/db"
import { getDb } from "@workspace/db/client"
import {
  TemplateRenderError,
  renderEmailTemplate,
} from "@workspace/emails/render"
import {
  AppError,
  extractMergeTagNames,
  resolveEmailRoute,
  type TriggerEmailType,
} from "@workspace/shared"

const PREVIEW_UNSUBSCRIBE_URL = "https://example.com/preview/unsubscribe"
const PREVIEW_POSTAL_ADDRESS = "123 Preview Street, Sample City, ST 00000"

export const PREVIEW_SAMPLE_MERGE: Readonly<Record<string, string>> = {
  first_name: "Maria",
  offer_name: "Sample offer",
  cta_url: "https://example.com/preview/cta",
  postal_address: PREVIEW_POSTAL_ADDRESS,
  unsubscribe_url: PREVIEW_UNSUBSCRIBE_URL,
  tier_label: "Premium",
}

export type PreviewTemplateInput = {
  subject: string
  bodySource: string
  mergeData?: Record<string, string>
  emailType?: TriggerEmailType
  offerId?: string | null
}

export type PreviewTemplateResult = {
  html: string
  text: string
  subject: string
  missing_tags: string[]
}

export async function previewTemplate(
  input: PreviewTemplateInput
): Promise<PreviewTemplateResult> {
  const postalAddress = await resolvePreviewPostalAddress(
    input.emailType,
    input.offerId ?? null
  )
  const tagNames = extractMergeTagNames(input.subject, input.bodySource)
  const mergeData: Record<string, string> = {
    ...PREVIEW_SAMPLE_MERGE,
    ...(input.mergeData ?? {}),
    postal_address: postalAddress,
  }
  const missing: string[] = []
  for (const name of tagNames) {
    const value = mergeData[name]
    if (value == null || value.trim() === "") {
      missing.push(name)
      mergeData[name] = `[missing:${name}]`
    }
  }

  try {
    const rendered = await renderEmailTemplate({
      source: input.bodySource,
      subject: input.subject,
      mergeData,
      unsubscribeUrl: PREVIEW_UNSUBSCRIBE_URL,
      postalAddress,
    })
    return {
      html: rendered.html,
      text: rendered.text,
      subject: rendered.subject,
      missing_tags: missing,
    }
  } catch (error) {
    if (error instanceof TemplateRenderError) {
      throw AppError.validationFailed([
        {
          path: "body_source",
          message:
            error.code === "timeout"
              ? "TEMPLATE_RENDER_TIMEOUT"
              : error.code === "merge_data"
                ? "TEMPLATE_PREVIEW_MERGE_FAILED"
                : "TEMPLATE_RENDER_FAILED",
        },
      ])
    }
    throw error
  }
}

async function resolvePreviewPostalAddress(
  emailType: TriggerEmailType | undefined,
  offerId: string | null
): Promise<string> {
  if (!emailType) {
    return PREVIEW_POSTAL_ADDRESS
  }

  const db = getDb()
  const route = await resolveEmailRoute(db, emailType, offerId)
  if (!route) {
    return PREVIEW_POSTAL_ADDRESS
  }

  const [fromSender] = await db
    .select({ postalAddress: sender.postalAddress })
    .from(sender)
    .where(eq(sender.id, route.senderId))
    .limit(1)

  const postal = fromSender?.postalAddress?.trim()
  return postal && postal.length > 0 ? postal : PREVIEW_POSTAL_ADDRESS
}
