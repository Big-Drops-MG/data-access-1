import { jsonForRole } from "@/lib/api-response"
import { handler } from "@/lib/handler"
import {
  createTemplateAsset,
  listTemplateAssets,
  type TemplateAssetListScope,
} from "@/lib/template-assets/service"
import { requireTemplatesStaffAccess } from "@/lib/templates/staff-access"
import { parseOrThrow } from "@/lib/zod-parse"
import { AppError, uuidSchema } from "@workspace/shared"

function listScope(request: Request): TemplateAssetListScope | undefined {
  const url = new URL(request.url)
  const templateIdRaw = url.searchParams.get("template_id")?.trim()
  if (templateIdRaw) {
    return {
      kind: "template",
      templateId: parseOrThrow(uuidSchema, templateIdRaw),
    }
  }
  if (url.searchParams.get("library") === "1") {
    return { kind: "library" }
  }
  return undefined
}

/** GET /api/templates/assets — list uploaded template assets. */
async function handleGet(request: Request): Promise<Response> {
  await requireTemplatesStaffAccess(request, "GET")
  const result = await listTemplateAssets(listScope(request))
  return Response.json(result)
}

/** POST /api/templates/assets — upload a PNG/JPG asset to S3. */
async function handlePost(request: Request): Promise<Response> {
  const session = await requireTemplatesStaffAccess(request, "POST")
  const contentType = request.headers.get("content-type") ?? ""
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    throw AppError.validationFailed([
      {
        path: "file",
        message: "Expected multipart/form-data with an image file",
      },
    ])
  }

  const form = await request.formData()
  const file = form.get("file")
  if (!(file instanceof File)) {
    throw AppError.validationFailed([
      { path: "file", message: "Image file is required" },
    ])
  }

  const aliasRaw = form.get("alias")
  const alias = typeof aliasRaw === "string" ? aliasRaw : null
  const templateIdRaw = form.get("template_id")
  const templateId =
    typeof templateIdRaw === "string" && templateIdRaw.trim().length > 0
      ? uuidSchema.parse(templateIdRaw)
      : null

  const created = await createTemplateAsset({
    file,
    actorUserId: session.id,
    templateId,
    alias,
  })
  return jsonForRole(session.role, created, { status: 201 })
}

export const GET = handler(handleGet)
export const POST = handler(handlePost)
