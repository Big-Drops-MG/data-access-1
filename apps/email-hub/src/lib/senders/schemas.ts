import { z } from "zod"

import {
  emailSchema,
  paginationSchema,
  uuidSchema,
} from "@workspace/shared/client"

/**
 * Email local-part: lowercase, 1–64 chars, alnum with interior `. _ + -`.
 * Composed with the domain name via `emailSchema` in the service.
 */
export const localPartSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(
    z
      .string()
      .min(1)
      .max(64)
      .regex(
        /^(?:[a-z0-9]|[a-z0-9][a-z0-9._+-]*[a-z0-9])$/,
        "Must be a valid email local part"
      )
  )

export const senderStatusSchema = z.enum([
  "active",
  "inactive",
  "pending_verification",
])

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 31 || code === 127) {
      return true
    }
  }
  return false
}

export const postalAddressSchema = z
  .string()
  .trim()
  .min(1, "Postal address is required")
  .max(500)
  .refine(
    (value) => !hasControlCharacter(value),
    "Postal address contains invalid characters"
  )

export const senderListQuerySchema = paginationSchema
  .extend({
    cursor: uuidSchema.optional(),
    status: senderStatusSchema.optional(),
    domain_id: uuidSchema.optional(),
    offer_id: uuidSchema.optional(),
  })
  .strict()

export const createSenderBodySchema = z
  .object({
    domain_id: uuidSchema,
    from_name: z.string().trim().min(1).max(200),
    local_part: localPartSchema,
    postal_address: postalAddressSchema,
    reply_to: emailSchema.nullable().optional(),
    offer_id: uuidSchema.optional(),
  })
  .strict()

export const updateSenderBodySchema = z
  .object({
    version: z.number().int().positive(),
    from_name: z.string().trim().min(1).max(200).optional(),
    local_part: localPartSchema.optional(),
    postal_address: postalAddressSchema.optional(),
    reply_to: emailSchema.nullable().optional(),
    status: senderStatusSchema.optional(),
  })
  .strict()
  .refine(
    (body) =>
      body.from_name !== undefined ||
      body.local_part !== undefined ||
      body.postal_address !== undefined ||
      body.reply_to !== undefined ||
      body.status !== undefined,
    {
      message:
        "At least one of from_name, local_part, postal_address, reply_to, or status is required",
    }
  )

export const senderIdParamSchema = uuidSchema
