import { Readable } from "node:stream"

import { AppError } from "@workspace/shared"

import { handler } from "@/lib/handler"
import { getTemplateAssetStorage } from "@/lib/template-assets/storage"
import { requireTemplatesStaffAccess } from "@/lib/templates/staff-access"

type RouteContext = {
  params: Promise<{ key: string }>
}

/** GET /api/templates/assets/file/:key — serve local-dev asset bytes. */
async function handleGet(
  request: Request,
  context: RouteContext
): Promise<Response> {
  await requireTemplatesStaffAccess(request, "GET")
  const { key: rawKey } = await context.params
  const key = decodeURIComponent(rawKey)
  if (!key || key.includes("..") || key.startsWith("/") || key.includes("\\")) {
    throw AppError.badRequest([{ path: "key", message: "Invalid asset key" }])
  }

  const storage = getTemplateAssetStorage()
  if (!storage.openLocalStream) {
    throw AppError.notFound([
      { path: "key", message: "Local asset serving is unavailable" },
    ])
  }

  const stream = storage.openLocalStream(key)
  const webStream = Readable.toWeb(stream) as unknown as ReadableStream
  const extension = key.split(".").pop()?.toLowerCase()
  const contentType =
    extension === "png"
      ? "image/png"
      : extension === "jpg" || extension === "jpeg"
        ? "image/jpeg"
        : "application/octet-stream"

  return new Response(webStream, {
    headers: {
      "content-type": contentType,
      "cache-control": "private, max-age=3600",
    },
  })
}

export const GET = handler(handleGet)
