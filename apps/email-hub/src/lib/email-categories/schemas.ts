import { z } from "zod"

export const emailCategoryKindSchema = z.enum(["transactional", "relationship"])

export const createEmailCategorySchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(1, "Key is required")
      .max(64, "Key must be at most 64 characters")
      .regex(
        /^[a-z0-9_]+$/,
        "Key must contain only lowercase letters, numbers, and underscores"
      ),
    name: z
      .string()
      .trim()
      .min(1, "Name is required")
      .max(120, "Name must be at most 120 characters"),
    description: z
      .string()
      .trim()
      .max(500, "Description must be at most 500 characters")
      .nullable()
      .optional(),
    kind: emailCategoryKindSchema,
    default_opted_in: z.boolean().optional().default(true),
    is_active: z.boolean().optional().default(true),
  })
  .strict()

export const updateEmailCategorySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Name is required")
      .max(120, "Name must be at most 120 characters")
      .optional(),
    description: z
      .string()
      .trim()
      .max(500, "Description must be at most 500 characters")
      .nullable()
      .optional(),
    kind: emailCategoryKindSchema.optional(),
    default_opted_in: z.boolean().optional(),
    is_active: z.boolean().optional(),
  })
  .strict()

export type CreateEmailCategoryInput = z.infer<typeof createEmailCategorySchema>
export type UpdateEmailCategoryInput = z.infer<typeof updateEmailCategorySchema>
