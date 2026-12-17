import { eq } from "drizzle-orm"

import { offer, sender } from "@workspace/db"
import { getDb } from "@workspace/db/client"
import {
  TemplateRenderError,
  renderEmailTemplate,
} from "@workspace/emails/render"
import {
  AppError,
  extractMergeTagNames,
  loadTemplateAssetMergeData,
  resolveEmailRoute,
  resolveUnsubscribeOrigin,
  rewriteTemplateAssetUrlsInSource,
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
  templateId?: string | null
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
  const [postalAddress, resolvedUnsubscribeUrl, assetMergeData] =
    await Promise.all([
      resolvePreviewPostalAddress(input.emailType, input.offerId ?? null),
      resolvePreviewUnsubscribeUrl(input.offerId ?? null),
      input.templateId
        ? loadTemplateAssetMergeData(getDb(), input.templateId)
        : Promise.resolve({} as Record<string, string>),
    ])
  const tagNames = extractMergeTagNames(input.subject, input.bodySource)
  const mergeData: Record<string, string> = {
    ...PREVIEW_SAMPLE_MERGE,
    ...assetMergeData,
    ...(input.mergeData ?? {}),
    postal_address: postalAddress,
    unsubscribe_url: resolvedUnsubscribeUrl,
  }
  const missing: string[] = []
  for (const name of tagNames) {
    const value = mergeData[name]
    if (value == null || value.trim() === "") {
      missing.push(name)
      mergeData[name] = missingTagPlaceholder(
        name,
        input.subject,
        input.bodySource
      )
    }
  }

  try {
    const rendered = await renderEmailTemplate({
      source: rewriteTemplateAssetUrlsInSource(input.bodySource),
      subject: input.subject,
      mergeData,
      unsubscribeUrl: resolvedUnsubscribeUrl,
      postalAddress,
      appendFooter: false,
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
          message: previewTemplateRenderErrorMessage(error),
        },
      ])
    }
    throw error
  }
}

/** Short toast/API reason for a sandbox render failure. */
export function previewTemplateRenderErrorMessage(
  error: TemplateRenderError
): string {
  if (error.code === "timeout") {
    return "Preview timed out while rendering the template"
  }
  const detail = error.message.trim()
  if (detail) {
    return detail
  }
  if (error.code === "merge_data") {
    return "A merge tag could not be filled with a valid value"
  }
  if (error.code === "worker_crashed") {
    return "Template render worker failed to start"
  }
  return "Could not render the template"
}

/**
 * Missing tags used in href/src must stay valid URLs for the sandbox;
 * other missing tags stay visible as `[missing:name]` in text.
 */
export function missingTagPlaceholder(
  name: string,
  subject: string,
  bodySource: string
): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const inUrlAttr = new RegExp(
    `(?:src|href)\\s*=\\s*["'][^"']*\\{\\{\\s*${escaped}\\s*\\}\\}`,
    "i"
  )
  if (inUrlAttr.test(bodySource) || inUrlAttr.test(subject)) {
    return `https://example.com/preview/missing/${encodeURIComponent(name)}`
  }
  return `[missing:${name}]`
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

async function resolvePreviewUnsubscribeUrl(
  offerId: string | null
): Promise<string> {
  if (!offerId) {
    return PREVIEW_UNSUBSCRIBE_URL
  }

  const db = getDb()
  const [row] = await db
    .select({
      unsubscribeMode: offer.unsubscribeMode,
      unsubscribeUrl: offer.unsubscribeUrl,
    })
    .from(offer)
    .where(eq(offer.id, offerId))
    .limit(1)

  if (!row) {
    return PREVIEW_UNSUBSCRIBE_URL
  }

  if (row.unsubscribeMode === "optizmo") {
    const url = row.unsubscribeUrl?.trim()
    return url && url.length > 0 ? url : PREVIEW_UNSUBSCRIBE_URL
  }

  const origin = await resolveUnsubscribeOrigin(db, process.env.BETTER_AUTH_URL)
  const cleanOrigin = (origin ?? "https://hub.example.com").replace(/\/+$/, "")
  return `${cleanOrigin}/unsubscribe/preview-token`
}
