import { z } from "zod"

import { suppressionSource } from "@workspace/db"
import { emailSchema, paginationSchema, uuidSchema } from "@workspace/shared"

/** Every stored `suppression_source`. Manual create still accepts only `manual`. */
export const suppressionSourceSchema = z.enum(suppressionSource.enumValues)

/** `suppression_scope` values. */
export const suppressionScopeSchema = z.enum(["global", "offer", "list_unsub"])

export const suppressionListQuerySchema = paginationSchema
  .extend({
    cursor: uuidSchema.optional(),
    source: suppressionSourceSchema.optional(),
    scope: suppressionScopeSchema.optional(),
    offer_id: uuidSchema.optional(),
    email: emailSchema.optional(),
    include_removed: z.enum(["true", "false"]).optional(),
  })
  .strict()

export const createSuppressionBodySchema = z
  .object({
    email: emailSchema,
    offer_id: uuidSchema.nullable().optional(),
    reason: z.literal("manual"),
  })
  .strict()

export const suppressionIdParamSchema = uuidSchema
