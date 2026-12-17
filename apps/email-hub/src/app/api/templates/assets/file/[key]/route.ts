import { Readable } from "node:stream"

import { AppError } from "@workspace/shared"

import { handler } from "@/lib/handler"
import {
  getTemplateAssetStorage,
  isTemplateAssetS3Configured,
} from "@/lib/template-assets/storage"

type RouteContext = {
  params: Promise<{ key: string }>
}

function publicAssetRedirect(key: string): Response | null {
  const base = process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL?.trim()
  if (!base || !isTemplateAssetS3Configured()) {
    return null
  }
  const target = `${base.replace(/\/$/, "")}/${key}`
  return Response.redirect(target, 302)
}

/**
 * GET /api/templates/assets/file/:key — public bytes for email clients.
 * Prefer a 302 to TEMPLATE_ASSETS_PUBLIC_BASE_URL when object storage is
 * configured; otherwise stream from local disk or S3 GetObject.
 */
async function handleGet(
  _request: Request,
  context: RouteContext
): Promise<Response> {
  const { key: rawKey } = await context.params
  const key = decodeURIComponent(rawKey)
  if (!key || key.includes("..") || key.startsWith("/") || key.includes("\\")) {
    throw AppError.badRequest([{ path: "key", message: "Invalid asset key" }])
  }

  const redirected = publicAssetRedirect(key)
  if (redirected) {
    return redirected
  }

  const storage = getTemplateAssetStorage()
  const stream = await storage.openStream(key)
  const webStream = Readable.toWeb(stream) as unknown as ReadableStream
  const extension = key.split(".").pop()?.toLowerCase()
  const contentType =
    extension === "png"
      ? "image/png"
      : extension === "jpg" || extension === "jpeg"
        ? "image/jpeg"
        : extension === "gif"
          ? "image/gif"
          : extension === "webp"
            ? "image/webp"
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
