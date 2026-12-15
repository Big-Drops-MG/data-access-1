import { z } from "zod"

import { emailSchema, paginationSchema, uuidSchema } from "@workspace/shared"

import { mergeDataSchema } from "@/lib/ext-emails/schemas"

export const templateStatusSchema = z.enum(["draft", "active", "archived"])
export const emailTypeSchema = z.enum([
  "thank_you",
  "feedback_request",
  "engagement",
])

export const templateListQuerySchema = paginationSchema
  .extend({
    cursor: uuidSchema.optional(),
    status: templateStatusSchema.optional(),
    email_type: emailTypeSchema.optional(),
    category_id: uuidSchema.optional(),
    offer_id: uuidSchema.optional(),
  })
  .strict()

export const createTemplateBodySchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    category_id: uuidSchema,
    email_type: emailTypeSchema,
    offer_id: uuidSchema.optional(),
  })
  .strict()

export const updateTemplateBodySchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    category_id: uuidSchema.optional(),
    status: templateStatusSchema.optional(),
  })
  .strict()
  .refine(
    (body) =>
      body.name !== undefined ||
      body.category_id !== undefined ||
      body.status !== undefined,
    { message: "At least one of name, category_id, or status is required" }
  )

export const createTemplateVersionBodySchema = z
  .object({
    subject: z.string().min(1).max(998),
    body_source: z.string().min(1).max(500_000),
  })
  .strict()

export const publishTemplateBodySchema = z
  .object({
    version_id: uuidSchema,
  })
  .strict()

export const testSendTemplateBodySchema = z
  .object({
    version_id: uuidSchema,
    offer_id: uuidSchema.nullable().optional(),
    idempotency_key: z.string().trim().min(1).max(200).optional(),
    merge_data: mergeDataSchema.optional(),
    email: emailSchema.optional(),
    to_self: z.literal(true).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.to_self && value.email) {
      ctx.addIssue({
        code: "custom",
        path: ["email"],
        message: "Send test to me does not take another address",
      })
    }
  })

export const templateIdParamSchema = uuidSchema

export const templateTestRecipientQuerySchema = z
  .object({
    email_type: emailTypeSchema,
    offer_id: uuidSchema.optional(),
  })
  .strict()
