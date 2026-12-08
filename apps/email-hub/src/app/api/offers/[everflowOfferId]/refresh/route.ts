import { getContextLogger } from "@workspace/logger"

import { handler } from "@/lib/handler"
import { offerIdParamSchema } from "@/lib/offers/schemas"
import { refreshOfferById } from "@/lib/offers/service"
import { requireOffersStaffAccess } from "@/lib/offers/staff-access"
import { parseOrThrow } from "@/lib/zod-parse"

type RouteContext = {
  params: Promise<{ everflowOfferId: string }>
}

async function handlePost(
  request: Request,
  context: RouteContext
): Promise<Response> {
  const session = await requireOffersStaffAccess(request, "POST")
  const params = await context.params
  const parsed = parseOrThrow(offerIdParamSchema, {
    id: params.everflowOfferId,
  })

  const refreshed = await refreshOfferById(parsed.id, {
    userId: session.id,
    requestId: request.headers.get("x-request-id"),
  })

  getContextLogger().info(
    {
      event: "offer.refreshed",
      offer_id: refreshed.id,
      everflow_offer_id: refreshed.everflow_offer_id,
      user_id: session.id,
    },
    "Offer refreshed from Everflow"
  )

  return Response.json(refreshed)
}

export const POST = handler(handlePost)
