import { z } from "zod"

import type {
  CreateSendInput,
  OfferOption,
  SenderRow,
  SendListItem,
  TemplateRow,
} from "@/features/sends/api"

export const ALL_OFFERS_VALUE = "all"
export const SEND_MIN_LEAD_MS = 5 * 60 * 1000
const FIVE_MINUTES_MS = 5 * 60 * 1000

export const AUDIENCE_SCOPE_OPTIONS = [
  { value: "lead", label: "Lead" },
  { value: "seed", label: "Seed" },
  { value: "both", label: "Both" },
] as const

export const VOLUME_MODE_OPTIONS = [
  { value: "percent", label: "%" },
  { value: "absolute", label: "Absolute" },
] as const

export const UNSUBSCRIBE_MODE_OPTIONS = [
  { value: "optizmo", label: "Optizmo" },
  { value: "custom", label: "Custom" },
] as const

const volumeModeSchema = z.enum(["percent", "absolute"])
const volumeValueSchema = z.coerce
  .number()
  .int()
  .positive("Enter a volume greater than 0")

const RESERVED_CUSTOM_HEADER_NAMES = new Set([
  "from",
  "to",
  "cc",
  "bcc",
  "subject",
  "reply-to",
  "date",
  "message-id",
  "mime-version",
  "content-type",
  "content-transfer-encoding",
  "list-unsubscribe",
  "list-unsubscribe-post",
  "feedback-id",
  "x-eh-id",
])

const customHeaderSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Header name is required")
    .max(100, "Header name is too long")
    .regex(/^[A-Za-z0-9-]+$/, "Use letters, numbers, and hyphens only")
    .refine(
      (name) => !RESERVED_CUSTOM_HEADER_NAMES.has(name.toLowerCase()),
      "This header is managed automatically"
    ),
  value: z
    .string()
    .trim()
    .min(1, "Header value is required")
    .max(1000, "Header value is too long")
    .regex(/^[^\r\n]+$/, "Header value cannot contain line breaks"),
})

export const sendFormSchema = z
  .object({
    name: z.string().trim().min(1, "Send name is required").max(200),
    template_version_id: z.string().uuid("Select a published template"),
    category_id: z.string().uuid("Select a published template"),
    sender_id: z.string().uuid("Select a sender"),
    offer_id: z.string().min(1),
    scheduled_for: z.iso.datetime("Pick a date and time"),
    audience_scope: z.enum(["lead", "seed", "both"]),
    volume_mode: volumeModeSchema,
    volume_value: volumeValueSchema,
    seed_volume_mode: volumeModeSchema,
    seed_volume_value: volumeValueSchema,
    unsubscribe_mode: z.enum(["optizmo", "custom"]).default("custom"),
    custom_unsubscribe_url: z.string().trim().max(2000).default(""),
    custom_headers: z.array(customHeaderSchema).max(50).default([]),
  })
  .strict()
  .superRefine((values, ctx) => {
    if (values.volume_mode === "percent" && values.volume_value > 100) {
      ctx.addIssue({
        code: "custom",
        path: ["volume_value"],
        message: "Percent volume cannot exceed 100",
      })
    }
    if (
      values.audience_scope === "both" &&
      values.seed_volume_mode === "percent" &&
      values.seed_volume_value > 100
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["seed_volume_value"],
        message: "Percent volume cannot exceed 100",
      })
    }
    const seen = new Set<string>()
    values.custom_headers.forEach((header, index) => {
      const key = header.name.toLowerCase()
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["custom_headers", index, "name"],
          message: "Duplicate header name",
        })
      } else {
        seen.add(key)
      }
    })
    if (
      values.unsubscribe_mode === "custom" &&
      values.custom_unsubscribe_url.trim() !== ""
    ) {
      try {
        const parsed = new URL(values.custom_unsubscribe_url.trim())
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          ctx.addIssue({
            code: "custom",
            path: ["custom_unsubscribe_url"],
            message: "Enter a valid http(s) URL",
          })
        }
      } catch {
        ctx.addIssue({
          code: "custom",
          path: ["custom_unsubscribe_url"],
          message: "Enter a valid http(s) URL",
        })
      }
    }
  })

export type SendFormValues = z.output<typeof sendFormSchema>

export type TemplateOption = {
  versionId: string
  label: string
  categoryId: string
  categoryName: string
}

export type SelectOption = {
  value: string
  label: string
}

export function defaultScheduledFor(now: Date = new Date()): string {
  const target = now.getTime() + 60 * 60 * 1000
  const rounded = Math.ceil(target / FIVE_MINUTES_MS) * FIVE_MINUTES_MS
  return new Date(rounded).toISOString()
}

export function isScheduleLeadValid(
  scheduledFor: string,
  now: Date = new Date()
): boolean {
  const ms = new Date(scheduledFor).getTime()
  return !Number.isNaN(ms) && ms >= now.getTime() + SEND_MIN_LEAD_MS
}

export function sendFormDefaults(
  initial: SendListItem | undefined,
  now: Date = new Date(),
  options: { defaultOfferId?: string | null } = {}
): SendFormValues {
  if (!initial) {
    return {
      name: "",
      template_version_id: "",
      category_id: "",
      sender_id: "",
      offer_id: options.defaultOfferId?.trim() || ALL_OFFERS_VALUE,
      scheduled_for: defaultScheduledFor(now),
      audience_scope: "lead",
      volume_mode: "percent",
      volume_value: 100,
      seed_volume_mode: "percent",
      seed_volume_value: 100,
      unsubscribe_mode: "custom",
      custom_unsubscribe_url: "",
      custom_headers: [],
    }
  }
  return {
    name: initial.name,
    template_version_id: initial.template_version_id,
    category_id: initial.category_id,
    sender_id: initial.sender_id,
    offer_id: initial.offer_id ?? ALL_OFFERS_VALUE,
    scheduled_for: initial.scheduled_for,
    audience_scope: initial.audience_scope,
    volume_mode: initial.volume_mode,
    volume_value: initial.volume_value,
    seed_volume_mode: initial.seed_volume_mode ?? "percent",
    seed_volume_value: initial.seed_volume_value ?? 100,
    unsubscribe_mode: initial.unsubscribe_mode ?? "custom",
    custom_unsubscribe_url: initial.custom_unsubscribe_url ?? "",
    custom_headers: initial.custom_headers ?? [],
  }
}

export function toSendPayload(values: SendFormValues): CreateSendInput {
  const both = values.audience_scope === "both"
  const customUnsubUrl =
    values.unsubscribe_mode === "custom" &&
    values.custom_unsubscribe_url.trim() !== ""
      ? values.custom_unsubscribe_url.trim()
      : null
  return {
    name: values.name.trim(),
    template_version_id: values.template_version_id,
    sender_id: values.sender_id,
    category_id: values.category_id,
    offer_id: values.offer_id === ALL_OFFERS_VALUE ? null : values.offer_id,
    scheduled_for: values.scheduled_for,
    audience_scope: values.audience_scope,
    volume_mode: values.volume_mode,
    volume_value: values.volume_value,
    seed_volume_mode: both ? values.seed_volume_mode : null,
    seed_volume_value: both ? values.seed_volume_value : null,
    unsubscribe_mode: values.unsubscribe_mode,
    custom_unsubscribe_url: customUnsubUrl,
    custom_headers: values.custom_headers.map((header) => ({
      name: header.name.trim(),
      value: header.value.trim(),
    })),
  }
}

export type ParsedCustomHeader = {
  name: string
  value: string
}

export function parseCustomHeadersJson(
  raw: string
): { headers: ParsedCustomHeader[] } | { error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { error: "Invalid JSON file." }
  }

  const entries: ParsedCustomHeader[] = []
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        return {
          error:
            "JSON array items must be objects with name (or key) and value.",
        }
      }
      const record = item as Record<string, unknown>
      const rawName = record.name ?? record.key
      const rawValue = record.value
      if (
        typeof rawName !== "string" ||
        (typeof rawValue !== "string" &&
          typeof rawValue !== "number" &&
          typeof rawValue !== "boolean")
      ) {
        return {
          error:
            "Each header item must have string name (or key) and value fields.",
        }
      }
      const name = rawName.trim()
      const value = String(rawValue).trim()
      if (name && value) {
        entries.push({ name, value })
      }
    }
  } else if (typeof parsed === "object" && parsed !== null) {
    for (const [rawName, rawValue] of Object.entries(
      parsed as Record<string, unknown>
    )) {
      if (
        typeof rawValue !== "string" &&
        typeof rawValue !== "number" &&
        typeof rawValue !== "boolean"
      ) {
        return {
          error: `Header "${rawName}" must have a string, number, or boolean value.`,
        }
      }
      const name = rawName.trim()
      const value = String(rawValue).trim()
      if (name && value) {
        entries.push({ name, value })
      }
    }
  } else {
    return {
      error:
        'JSON must be an object ({"Header-Name": "value"}) or an array of { name, value } objects.',
    }
  }

  if (entries.length === 0) {
    return { error: "No headers found in JSON file." }
  }

  return { headers: entries }
}

export function buildTemplateOptions(
  templates: TemplateRow[],
  initial?: SendListItem
): TemplateOption[] {
  const options = templates.flatMap((template) =>
    template.current_version_id
      ? [
          {
            versionId: template.current_version_id,
            label: `${template.name} · v${template.current_version_no ?? 1}`,
            categoryId: template.category_id,
            categoryName: template.category_name,
          },
        ]
      : []
  )
  if (
    initial &&
    !options.some((option) => option.versionId === initial.template_version_id)
  ) {
    const version =
      initial.template_version_no != null
        ? ` · v${initial.template_version_no}`
        : ""
    options.push({
      versionId: initial.template_version_id,
      label: `${initial.template_name ?? "Template"}${version} (not current)`,
      categoryId: initial.category_id,
      categoryName: initial.category_name ?? "",
    })
  }
  return options
}

export function buildSenderOptions(
  senders: SenderRow[],
  initial?: SendListItem
): SelectOption[] {
  const options = senders.map((sender) => ({
    value: sender.id,
    label: `${sender.from_name} <${sender.from_email}>`,
  }))
  if (
    initial &&
    !options.some((option) => option.value === initial.sender_id)
  ) {
    options.push({
      value: initial.sender_id,
      label: `${initial.sender_from_name ?? "Sender"} <${initial.sender_from_email ?? "unknown"}> (inactive)`,
    })
  }
  return options
}

export function buildOfferOptions(
  offers: OfferOption[],
  initial?: SendListItem
): SelectOption[] {
  const options: SelectOption[] = [
    { value: ALL_OFFERS_VALUE, label: "All offers" },
    ...offers.map((offer) => ({ value: offer.id, label: offer.name })),
  ]
  if (
    initial?.offer_id &&
    !options.some((option) => option.value === initial.offer_id)
  ) {
    options.push({
      value: initial.offer_id,
      label: `${initial.offer_name ?? initial.offer_external_ref ?? "Offer"} (inactive)`,
    })
  }
  return options
}

export function formatVolumeLabel(
  mode: "percent" | "absolute",
  value: number
): string {
  return mode === "percent" ? `${value}%` : String(value)
}
