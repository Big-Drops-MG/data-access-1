import { jsonForRole } from "@/lib/api-response"
import { handler } from "@/lib/handler"
import { requireRecipientsStaffAccess } from "@/lib/recipients/staff-access"
import { listSeedAccounts } from "@/lib/seeds/service"

async function handleGet(request: Request): Promise<Response> {
  const session = await requireRecipientsStaffAccess(request, "GET")
  const result = await listSeedAccounts()
  return jsonForRole(session.role, result)
}

export const GET = handler(handleGet)
