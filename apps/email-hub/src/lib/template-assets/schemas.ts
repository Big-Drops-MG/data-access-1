import { z } from "zod"

import {
  TEMPLATE_ASSET_ALIAS_MAX_LENGTH,
  TEMPLATE_ASSET_ALIAS_PATTERN,
} from "@workspace/shared"

/** Any UUID version. Uploads before the v7 id fix stored `randomUUID()` v4 values. */
export const templateAssetIdSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.uuid())

export const templateAssetAliasSchema = z
  .string()
  .trim()
  .min(1, "Alias is required")
  .max(
    TEMPLATE_ASSET_ALIAS_MAX_LENGTH,
    `Alias must be at most ${TEMPLATE_ASSET_ALIAS_MAX_LENGTH} characters`
  )
  .regex(
    TEMPLATE_ASSET_ALIAS_PATTERN,
    "Alias must be a merge-tag name like brand_logo"
  )

export const updateTemplateAssetSchema = z
  .object({
    alias: templateAssetAliasSchema,
  })
  .strict()

export type UpdateTemplateAssetInput = z.infer<typeof updateTemplateAssetSchema>
