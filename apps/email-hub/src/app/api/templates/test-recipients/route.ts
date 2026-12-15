import { templateTestRecipientQuerySchema } from "@/lib/templates/schemas"
import { listTemplateTestRecipients } from "@/lib/templates/template-test-recipients"
import { requireTemplatesStaffAccess } from "@/lib/templates/staff-access"
import { handler } from "@/lib/handler"
import { parseOrThrow } from "@/lib/zod-parse"

export const runtime = "nodejs"

/** GET /api/templates/test-recipients — saved test addresses for an offer and email type. */
async function handleGet(request: Request): Promise<Response> {
  await requireTemplatesStaffAccess(request, "GET")
  const url = new URL(request.url)
  const query = parseOrThrow(
    templateTestRecipientQuerySchema,
    Object.fromEntries(url.searchParams.entries())
  )
  const data = await listTemplateTestRecipients({
    emailType: query.email_type,
    offerId: query.offer_id ?? null,
  })
  return Response.json({ data })
}

export const GET = handler(handleGet)
