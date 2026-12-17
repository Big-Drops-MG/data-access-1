import { sendFormTestSendBodySchema } from "@/lib/sends/schemas"
import { requireSendsStaffAccess } from "@/lib/sends/staff-access"
import { sendFormTestSend } from "@/lib/sends/test-send"
import { handler } from "@/lib/handler"
import { parseJsonBody, parseOrThrow } from "@/lib/zod-parse"

export const runtime = "nodejs"

/**
 * POST /api/sends/test-send — queue environment=test messages for allowlisted
 * staff addresses using the New send form template version.
 */
async function handlePost(request: Request): Promise<Response> {
  const session = await requireSendsStaffAccess(request, "POST")
  const body = parseOrThrow(
    sendFormTestSendBodySchema,
    await parseJsonBody(request)
  )

  const result = await sendFormTestSend(
    {
      templateVersionId: body.template_version_id,
      offerId: body.offer_id ?? null,
      senderId: body.sender_id ?? null,
      unsubscribeMode: body.unsubscribe_mode,
      customUnsubscribeUrl: body.custom_unsubscribe_url ?? null,
      emails: body.emails,
    },
    {
      userId: session.id,
      requestId: request.headers.get("x-request-id"),
    }
  )

  return Response.json(result, { status: 202 })
}

export const POST = handler(handlePost)
