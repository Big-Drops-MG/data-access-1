export const TEMPLATE_ASSET_MAX_BYTES = 5 * 1024 * 1024

export const TEMPLATE_ASSET_ACCEPT =
  "image/png,image/jpeg,.png,.jpg,.jpeg" as const

const ALLOWED_MIME_TYPES = new Set(["image/png", "image/jpeg"])

const ALLOWED_EXTENSIONS = new Set(["png", "jpg", "jpeg"])

export type TemplateAssetStatus = "uploading" | "ready" | "error"

export type TemplateAssetItem = {
  id: string
  file: File
  previewUrl: string
  alias: string
  url: string
  status: TemplateAssetStatus
  progress: number
  error?: string
}

export function isAllowedTemplateAssetType(file: File): boolean {
  if (ALLOWED_MIME_TYPES.has(file.type)) {
    return true
  }
  const extension = file.name.split(".").pop()?.toLowerCase()
  return extension != null && ALLOWED_EXTENSIONS.has(extension)
}

export function validateTemplateAssetFile(file: File): string | null {
  if (!isAllowedTemplateAssetType(file)) {
    return "Only PNG and JPG images are allowed"
  }
  if (file.size > TEMPLATE_ASSET_MAX_BYTES) {
    return "Each image must be 5 MB or smaller"
  }
  if (file.size === 0) {
    return "File is empty"
  }
  return null
}

export function formatAssetBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function aliasFromFileName(name: string): string {
  const trimmed = name.trim()
  const dot = trimmed.lastIndexOf(".")
  if (dot <= 0) {
    return trimmed
  }
  return trimmed.slice(0, dot)
}

export function createTemplateAssetItem(file: File): TemplateAssetItem {
  const id = crypto.randomUUID()
  const previewUrl = URL.createObjectURL(file)
  return {
    id,
    file,
    previewUrl,
    alias: aliasFromFileName(file.name),
    url: "",
    status: "uploading",
    progress: 0,
  }
}

export function markTemplateAssetReady(
  asset: TemplateAssetItem
): TemplateAssetItem {
  return {
    ...asset,
    status: "ready",
    progress: 100,
    url: asset.previewUrl,
    error: undefined,
  }
}

export function revokeTemplateAssetPreview(asset: TemplateAssetItem): void {
  URL.revokeObjectURL(asset.previewUrl)
}
