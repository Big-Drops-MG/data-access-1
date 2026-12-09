import { jsonForRole } from "@/lib/api-response"
import { createEmailCategorySchema } from "@/lib/email-categories/schemas"
import {
  createEmailCategory,
  listEmailCategories,
} from "@/lib/email-categories/service"
import { requireEmailCategoriesStaffAccess } from "@/lib/email-categories/staff-access"
import { handler } from "@/lib/handler"
import { parseOrThrow } from "@/lib/zod-parse"

/** GET /api/email-categories — active categories (Viewer+). */
async function handleGet(request: Request): Promise<Response> {
  await requireEmailCategoriesStaffAccess(request, "GET")
  const result = await listEmailCategories()
  return Response.json(result)
}

/** POST /api/email-categories — create a category (Operator+). */
async function handlePost(request: Request): Promise<Response> {
  const session = await requireEmailCategoriesStaffAccess(request, "POST")
  const body = parseOrThrow(createEmailCategorySchema, await request.json())
  const created = await createEmailCategory(body, session.id)
  return jsonForRole(session.role, created, { status: 201 })
}

export const GET = handler(handleGet)
export const POST = handler(handlePost)
