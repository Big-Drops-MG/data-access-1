import { jsonForRole } from "@/lib/api-response"
import { handler } from "@/lib/handler"
import {
  templateAssetIdSchema,
  updateTemplateAssetSchema,
} from "@/lib/template-assets/schemas"
import {
  deleteTemplateAsset,
  updateTemplateAssetAlias,
} from "@/lib/template-assets/service"
import { requireTemplatesStaffAccess } from "@/lib/templates/staff-access"
import { parseOrThrow } from "@/lib/zod-parse"

type RouteContext = {
  params: Promise<{ id: string }>
}

/** PATCH /api/templates/assets/:id — update alias. */
async function handlePatch(
  request: Request,
  context: RouteContext
): Promise<Response> {
  const session = await requireTemplatesStaffAccess(request, "PATCH")
  const { id } = await context.params
  const assetId = parseOrThrow(templateAssetIdSchema, id)
  const body = parseOrThrow(updateTemplateAssetSchema, await request.json())
  const updated = await updateTemplateAssetAlias(assetId, body.alias)
  return jsonForRole(session.role, updated)
}

/** DELETE /api/templates/assets/:id — delete DB row and S3 object. */
async function handleDelete(
  request: Request,
  context: RouteContext
): Promise<Response> {
  await requireTemplatesStaffAccess(request, "DELETE")
  const { id } = await context.params
  const assetId = parseOrThrow(templateAssetIdSchema, id)
  await deleteTemplateAsset(assetId)
  return new Response(null, { status: 204 })
}

export const PATCH = handler(handlePatch)
export const DELETE = handler(handleDelete)
