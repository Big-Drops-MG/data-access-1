import { AppError } from "@workspace/shared"
import { z } from "zod"

import { jsonForRole } from "@/lib/api-response"
import { handler } from "@/lib/handler"
import { requireRecipientsStaffAccess } from "@/lib/recipients/staff-access"
import {
  DIGITAL_BULLDOGS_LIST_DEFAULT_LIMIT,
  DIGITAL_BULLDOGS_LIST_MAX_LIMIT,
  listDigitalBulldogsSeeds,
} from "@/lib/seeds/digital-bulldogs"

const listQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(DIGITAL_BULLDOGS_LIST_MAX_LIMIT)
    .default(DIGITAL_BULLDOGS_LIST_DEFAULT_LIMIT),
  cursor: z.string().uuid().optional(),
  status: z.enum(["active", "bounced"]).optional(),
})

async function handleGet(request: Request): Promise<Response> {
  const session = await requireRecipientsStaffAccess(request, "GET")
  const url = new URL(request.url)
  const parsed = listQuerySchema.safeParse({
    limit: url.searchParams.get("limit") ?? undefined,
    cursor: url.searchParams.get("cursor") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
  })
  if (!parsed.success) {
    throw AppError.validationFailed(
      parsed.error.issues.map((issue) => ({
        path: issue.path.join(".") || "query",
        message: issue.message,
      }))
    )
  }

  const result = await listDigitalBulldogsSeeds(parsed.data)
  return jsonForRole(session.role, result)
}

export const GET = handler(handleGet)
