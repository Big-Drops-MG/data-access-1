import { uuidSchema } from "@workspace/shared"

import { jsonForRole } from "@/lib/api-response"
import { updateEmailCategorySchema } from "@/lib/email-categories/schemas"
import { updateEmailCategory } from "@/lib/email-categories/service"
import { requireEmailCategoriesStaffAccess } from "@/lib/email-categories/staff-access"
import { handler } from "@/lib/handler"
import { parseOrThrow } from "@/lib/zod-parse"

type RouteContext = {
  params: Promise<{ id: string }>
}

/** PATCH /api/email-categories/:id — update a category (Operator+). */
async function handlePatch(
  request: Request,
  context: RouteContext
): Promise<Response> {
  const session = await requireEmailCategoriesStaffAccess(request, "PATCH")
  const { id } = await context.params
  const categoryId = parseOrThrow(uuidSchema, id)
  const body = parseOrThrow(updateEmailCategorySchema, await request.json())
  const updated = await updateEmailCategory(categoryId, body)
  return jsonForRole(session.role, updated)
}

export const PATCH = handler(handlePatch)
