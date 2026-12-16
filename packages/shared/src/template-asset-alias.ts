/**
 * Template asset aliases are merge-tag names: `{{brand_logo}}` in HTML
 * resolves to the asset public URL at preview/send time.
 */

export const TEMPLATE_ASSET_ALIAS_MAX_LENGTH = 64

export const TEMPLATE_ASSET_ALIAS_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

export function isTemplateAssetAlias(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= TEMPLATE_ASSET_ALIAS_MAX_LENGTH &&
    TEMPLATE_ASSET_ALIAS_PATTERN.test(value)
  )
}

/** Turn a file name or free-form label into a merge-tag-safe alias. */
export function sanitizeTemplateAssetAlias(raw: string): string {
  const withoutExt = raw.trim().replace(/\.[^.]+$/, "")
  let cleaned = withoutExt
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
  if (!cleaned) {
    cleaned = "image"
  }
  if (!/^[A-Za-z_]/.test(cleaned)) {
    cleaned = `_${cleaned}`
  }
  return cleaned.slice(0, TEMPLATE_ASSET_ALIAS_MAX_LENGTH)
}

export type TemplateAssetAliasSource = {
  alias: string
  publicUrl: string
}

/**
 * Map asset aliases to public URLs for merge substitution.
 * Invalid aliases are skipped. First occurrence of a duplicate alias wins
 * (callers should pass newest-first rows).
 */
export function mergeDataFromTemplateAssets(
  assets: readonly TemplateAssetAliasSource[]
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const asset of assets) {
    const alias = asset.alias.trim()
    if (!isTemplateAssetAlias(alias) || alias in out) {
      continue
    }
    const url = asset.publicUrl.trim()
    if (!url) {
      continue
    }
    out[alias] = url
  }
  return out
}
