import { z } from "zod"

/** Any UUID version. Uploads before the v7 id fix stored `randomUUID()` v4 values. */
export const templateAssetIdSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.uuid())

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
