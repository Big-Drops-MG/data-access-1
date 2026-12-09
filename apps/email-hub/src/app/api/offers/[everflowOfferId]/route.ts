import { handler } from "@/lib/handler"
import {
  everflowOfferIdParamSchema,
  offerIdParamSchema,
  updateOfferUnsubscribeBodySchema,
} from "@/lib/offers/schemas"
import {
  getOfferByEverflowId,
  updateOfferUnsubscribeSettings,
} from "@/lib/offers/service"
import { requireOffersStaffAccess } from "@/lib/offers/staff-access"
import { parseJsonBody, parseOrThrow } from "@/lib/zod-parse"

type RouteContext = {
  params: Promise<{ everflowOfferId: string }>
}

async function handleGet(
  request: Request,
  context: RouteContext
): Promise<Response> {
  await requireOffersStaffAccess(request, "GET")
  const params = await context.params
  const parsed = parseOrThrow(everflowOfferIdParamSchema, {
    everflow_offer_id: params.everflowOfferId,
  })

  const result = await getOfferByEverflowId(parsed.everflow_offer_id)
  return Response.json(result)
}

async function handlePatch(
  request: Request,
  context: RouteContext
): Promise<Response> {
  const session = await requireOffersStaffAccess(request, "PATCH")
  const params = await context.params
  const { id } = parseOrThrow(offerIdParamSchema, {
    id: params.everflowOfferId,
  })
  const body = parseOrThrow(
    updateOfferUnsubscribeBodySchema,
    await parseJsonBody(request)
  )

  const updated = await updateOfferUnsubscribeSettings(
    id,
    {
      unsubscribeMode: body.unsubscribe_mode,
      optizmoOneClick: body.optizmo_one_click,
    },
    {
      userId: session.id,
      requestId: request.headers.get("x-request-id"),
    }
  )

  return Response.json(updated)
}

export const GET = handler(handleGet)
export const PATCH = handler(handlePatch)
