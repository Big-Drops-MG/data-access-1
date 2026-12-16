import {
  isErrorCode,
  sanitizeTemplateAssetAlias,
  type AppErrorDetail,
  type ErrorCode,
} from "@workspace/shared/client"

import { ApiError } from "@/lib/api-client"
import { redirectToLogin } from "@/lib/auth-redirect"

export const TEMPLATE_ASSET_MAX_BYTES = 5 * 1024 * 1024

export const TEMPLATE_ASSET_ACCEPT =
  "image/png,image/jpeg,.png,.jpg,.jpeg" as const

const ALLOWED_MIME_TYPES = new Set(["image/png", "image/jpeg"])

const ALLOWED_EXTENSIONS = new Set(["png", "jpg", "jpeg"])

export type TemplateAssetStatus = "uploading" | "ready" | "error"

export type UploadedTemplateAsset = {
  id: string
  template_id: string | null
  alias: string
  file_name: string
  content_type: string
  size_bytes: number
  public_url: string
  created_at: string
}

export type TemplateAssetCard = {
  id: string
  fileName: string
  sizeBytes: number
  previewUrl: string
  alias: string
  url: string
  status: TemplateAssetStatus
  progress: number
  error?: string
  persisted: boolean
  file?: File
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
  return sanitizeTemplateAssetAlias(name)
}

export function createUploadingAssetCard(file: File): TemplateAssetCard {
  return {
    id: crypto.randomUUID(),
    fileName: file.name,
    sizeBytes: file.size,
    previewUrl: URL.createObjectURL(file),
    alias: aliasFromFileName(file.name),
    url: "",
    status: "uploading",
    progress: 0,
    persisted: false,
    file,
  }
}

export function assetCardFromRecord(
  record: UploadedTemplateAsset
): TemplateAssetCard {
  return {
    id: record.id,
    fileName: record.file_name,
    sizeBytes: record.size_bytes,
    previewUrl: record.public_url,
    alias: record.alias,
    url: record.public_url,
    status: "ready",
    progress: 100,
    persisted: true,
  }
}

export function revokeTemplateAssetPreview(asset: {
  previewUrl: string
}): void {
  if (asset.previewUrl.startsWith("blob:")) {
    URL.revokeObjectURL(asset.previewUrl)
  }
}

export function uploadProgressPercent(loaded: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) {
    return 0
  }
  return Math.min(95, Math.round((loaded / total) * 100))
}

/** Insert markup that resolves `{{alias}}` to the asset URL at preview/send. */
export function templateAssetImgTag(alias: string): string {
  const name = sanitizeTemplateAssetAlias(alias)
  return `<img src="{{${name}}}" alt="${escapeHtmlAttr(name)}" />`
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
}

type ErrorBody = {
  error?: {
    code?: string
    message?: string
    details?: AppErrorDetail[]
  }
}

function errorFromXhr(xhr: XMLHttpRequest): ApiError {
  let message = xhr.statusText || `Request failed (${xhr.status})`
  let code: ErrorCode | string | undefined
  let details: AppErrorDetail[] = []
  try {
    const body = JSON.parse(xhr.responseText) as ErrorBody
    if (body.error?.message?.trim()) {
      message = body.error.message.trim()
    }
    const codeRaw = body.error?.code
    if (typeof codeRaw === "string") {
      code = isErrorCode(codeRaw) ? codeRaw : codeRaw
    }
    if (Array.isArray(body.error?.details)) {
      details = body.error.details
    }
  } catch {
    message = xhr.statusText || message
  }
  return new ApiError(
    message,
    xhr.status,
    code,
    xhr.getResponseHeader("x-request-id") ?? undefined,
    details
  )
}

export function uploadTemplateAsset(input: {
  file: File
  alias: string
  templateId: string
  onProgress?: (percent: number) => void
  signal?: AbortSignal
}): Promise<UploadedTemplateAsset> {
  return new Promise((resolve, reject) => {
    if (input.signal?.aborted) {
      reject(new DOMException("Upload aborted", "AbortError"))
      return
    }

    const xhr = new XMLHttpRequest()
    let settled = false
    const finish = (run: () => void) => {
      if (settled) {
        return
      }
      settled = true
      input.signal?.removeEventListener("abort", onSignalAbort)
      run()
    }
    const failAbort = () => {
      finish(() => reject(new DOMException("Upload aborted", "AbortError")))
    }
    const onSignalAbort = () => {
      xhr.abort()
      failAbort()
    }

    input.signal?.addEventListener("abort", onSignalAbort)
    xhr.onabort = failAbort
    xhr.open("POST", "/api/templates/assets")
    xhr.withCredentials = true
    xhr.setRequestHeader("Accept", "application/json")
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) {
        return
      }
      input.onProgress?.(uploadProgressPercent(event.loaded, event.total))
    }
    xhr.onerror = () => {
      finish(() =>
        reject(new ApiError("Could not upload image", xhr.status || 0))
      )
    }
    xhr.onload = () => {
      finish(() => {
        if (xhr.status === 401 && typeof window !== "undefined") {
          redirectToLogin(
            `${window.location.pathname}${window.location.search}`
          )
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText) as UploadedTemplateAsset)
          } catch {
            reject(new ApiError("Could not upload image", xhr.status))
          }
          return
        }
        reject(errorFromXhr(xhr))
      })
    }

    const form = new FormData()
    form.set("file", input.file)
    form.set("alias", input.alias)
    form.set("template_id", input.templateId)
    xhr.send(form)
  })
}
