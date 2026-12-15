import { z } from "zod"

export const updateTemplateAssetSchema = z
  .object({
    alias: z
      .string()
      .trim()
      .min(1, "Alias is required")
      .max(120, "Alias must be at most 120 characters"),
  })
  .strict()

export type UpdateTemplateAssetInput = z.infer<typeof updateTemplateAssetSchema>
