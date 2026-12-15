import { Readable } from "node:stream"

import { AppError } from "@workspace/shared"

import { handler } from "@/lib/handler"
import { getTemplateAssetStorage } from "@/lib/template-assets/storage"

type RouteContext = {
  params: Promise<{ key: string }>
}

/** GET /api/templates/assets/file/:key — public bytes for local storage. The key is the capability. */
async function handleGet(
  _request: Request,
  context: RouteContext
): Promise<Response> {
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
      "cache-control": "public, max-age=31536000, immutable",
      "cross-origin-resource-policy": "cross-origin",
    },
  })
}

export const GET = handler(handleGet)
