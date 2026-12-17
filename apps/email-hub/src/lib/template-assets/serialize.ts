import type { TemplateAsset } from "@workspace/db"
import { rewriteTemplateAssetPublicUrl } from "@workspace/shared"

export type TemplateAssetJson = {
  id: string
  template_id: string | null
  alias: string
  file_name: string
  content_type: string
  size_bytes: number
  s3_key: string
  public_url: string
  created_at: string
}

export function serializeTemplateAsset(row: TemplateAsset): TemplateAssetJson {
  return {
    id: row.id,
    template_id: row.templateId,
    alias: row.alias,
    file_name: row.fileName,
    content_type: row.contentType,
    size_bytes: row.sizeBytes,
    s3_key: row.s3Key,
    public_url: rewriteTemplateAssetPublicUrl(row.publicUrl),
    created_at: row.createdAt.toISOString(),
  }
}
