import { z } from "zod"

import { emailSchema, paginationSchema, uuidSchema } from "@workspace/shared"

export const recipientStatusFilterSchema = z.enum(["active", "bounced"])

export const recipientListQuerySchema = paginationSchema
  .extend({
    cursor: uuidSchema.optional(),
    email: emailSchema.optional(),
    status: recipientStatusFilterSchema.optional(),
    unsubscribed: z.enum(["true", "false"]).optional(),
    opted_out_category_id: uuidSchema.optional(),
    offer_id: uuidSchema.optional(),
    has_activity: z.enum(["true", "false"]).optional(),
    type: z.enum(["lead", "seed"]).optional(),
  })
  .strict()

export const recipientIdParamSchema = uuidSchema
