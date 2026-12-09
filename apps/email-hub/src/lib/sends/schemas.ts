import { z } from "zod"

import {
  isoUtcTimestampSchema,
  paginationSchema,
  uuidSchema,
} from "@workspace/shared"

export const emailTypeSchema = z.enum([
  "thank_you",
  "feedback_request",
  "engagement",
])

export const sendStatusSchema = z.enum([
  "draft",
  "scheduled",
  "queued",
  "dispatching",
  "completed",
  "cancelled",
  "failed",
])

export const sendListQuerySchema = paginationSchema
  .extend({
    cursor: uuidSchema.optional(),
    status: sendStatusSchema.optional(),
    email_type: emailTypeSchema.optional(),
    offer_id: uuidSchema.optional(),
    sender_id: uuidSchema.optional(),
    category_id: uuidSchema.optional(),
    template_version_id: uuidSchema.optional(),
  })
  .strict()

export const sendNameSchema = z.string().trim().min(1).max(200)

export const sendAudienceScopeSchema = z.enum(["lead", "seed", "both"])
export const sendVolumeModeSchema = z.enum(["percent", "absolute"])

export const sendVolumeValueSchema = z.number().int().positive()

const sendAudienceVolumeFields = {
  audience_scope: sendAudienceScopeSchema.default("lead"),
  volume_mode: sendVolumeModeSchema.default("percent"),
  volume_value: sendVolumeValueSchema.default(100),
  seed_volume_mode: sendVolumeModeSchema.nullable().optional(),
  seed_volume_value: sendVolumeValueSchema.nullable().optional(),
}

function refineAudienceVolume<
  T extends {
    audience_scope?: "lead" | "seed" | "both"
    volume_mode?: "percent" | "absolute"
    volume_value?: number
    seed_volume_mode?: "percent" | "absolute" | null
    seed_volume_value?: number | null
  },
>(body: T, ctx: z.RefinementCtx) {
  if (
    body.volume_mode === "percent" &&
    body.volume_value != null &&
    body.volume_value > 100
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["volume_value"],
      message: "Percent volume cannot exceed 100",
    })
  }

  if (body.audience_scope === "both") {
    if (body.seed_volume_mode == null || body.seed_volume_value == null) {
      ctx.addIssue({
        code: "custom",
        path: ["seed_volume_value"],
        message: "Seed volume is required when audience is Both",
      })
    }
  } else if (
    body.audience_scope != null &&
    (body.seed_volume_mode != null || body.seed_volume_value != null)
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["seed_volume_value"],
      message: "Seed volume is only used when audience is Both",
    })
  }

  if (
    body.seed_volume_mode === "percent" &&
    body.seed_volume_value != null &&
    body.seed_volume_value > 100
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["seed_volume_value"],
      message: "Percent volume cannot exceed 100",
    })
  }
}

export const createSendBodySchema = z
  .object({
    name: sendNameSchema,
    template_version_id: uuidSchema,
    sender_id: uuidSchema,
    category_id: uuidSchema,
    offer_id: uuidSchema.nullable().optional(),
    scheduled_for: isoUtcTimestampSchema,
    ...sendAudienceVolumeFields,
  })
  .strict()
  .superRefine(refineAudienceVolume)

export const updateSendBodySchema = z
  .object({
    version: z.number().int().positive(),
    name: sendNameSchema.optional(),
    template_version_id: uuidSchema.optional(),
    sender_id: uuidSchema.optional(),
    category_id: uuidSchema.optional(),
    offer_id: uuidSchema.nullable().optional(),
    scheduled_for: isoUtcTimestampSchema.optional(),
    audience_scope: sendAudienceScopeSchema.optional(),
    volume_mode: sendVolumeModeSchema.optional(),
    volume_value: sendVolumeValueSchema.optional(),
    seed_volume_mode: sendVolumeModeSchema.nullable().optional(),
    seed_volume_value: sendVolumeValueSchema.nullable().optional(),
  })
  .strict()
  .refine(
    (body) =>
      body.name !== undefined ||
      body.template_version_id !== undefined ||
      body.sender_id !== undefined ||
      body.category_id !== undefined ||
      body.offer_id !== undefined ||
      body.scheduled_for !== undefined ||
      body.audience_scope !== undefined ||
      body.volume_mode !== undefined ||
      body.volume_value !== undefined ||
      body.seed_volume_mode !== undefined ||
      body.seed_volume_value !== undefined,
    {
      message:
        "At least one of name, template_version_id, sender_id, category_id, offer_id, scheduled_for, audience_scope, volume_mode, volume_value, seed_volume_mode, or seed_volume_value is required",
    }
  )
  .superRefine(refineAudienceVolume)

export const sendVersionBodySchema = z
  .object({
    version: z.number().int().positive(),
  })
  .strict()

export const deleteSendQuerySchema = z
  .object({
    version: z.coerce.number().int().positive(),
  })
  .strict()

export const sendIdParamSchema = uuidSchema
