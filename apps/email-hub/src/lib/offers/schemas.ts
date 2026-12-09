import { z } from "zod"

import { uuidSchema } from "@workspace/shared"

export const offerListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).default(100),
    status: z.enum(["active", "inactive"]).default("active"),
  })
  .strict()

export const offerUnsubscribeModeSchema = z.enum(["optizmo", "custom"])

export const importOfferBodySchema = z
  .object({
    everflow_offer_id: z.coerce
      .number()
      .int()
      .positive("Everflow offer ID must be a positive integer"),
    unsubscribe_mode: offerUnsubscribeModeSchema.optional(),
    optizmo_one_click: z.boolean().optional(),
  })
  .strict()

export const updateOfferUnsubscribeBodySchema = z
  .object({
    unsubscribe_mode: offerUnsubscribeModeSchema,
    optizmo_one_click: z.boolean().optional(),
  })
  .strict()

export const everflowOfferIdParamSchema = z
  .object({
    everflow_offer_id: z.coerce
      .number()
      .int()
      .positive("Everflow offer ID must be a positive integer"),
  })
  .strict()

export const offerIdParamSchema = z
  .object({
    id: uuidSchema,
  })
  .strict()
