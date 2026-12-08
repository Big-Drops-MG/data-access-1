import { getDb } from "@workspace/db/client"
import { getRequestId } from "@workspace/logger"
import {
  AppError,
  enqueueDigitalBulldogsSeedSync,
  getDigitalBulldogsSyncState,
  resolveDigitalBulldogsApiKey,
} from "@workspace/shared"

import { jsonForRole } from "@/lib/api-response"
import { handler } from "@/lib/handler"
import { requireRecipientsStaffAccess } from "@/lib/recipients/staff-access"
import { getSyncQueue } from "@/lib/sync-queue"

async function handleGet(request: Request): Promise<Response> {
  const session = await requireRecipientsStaffAccess(request, "GET")
  const db = getDb()
  const state = await getDigitalBulldogsSyncState(db)
  const configured = Boolean(
    resolveDigitalBulldogsApiKey({
      DIGITAL_BULLDOGS_API_KEY: process.env.DIGITAL_BULLDOGS_API_KEY,
    })
  )
  return jsonForRole(session.role, {
    configured,
    sync: state,
  })
}

async function handlePost(request: Request): Promise<Response> {
  const session = await requireRecipientsStaffAccess(request, "POST")
  const configured = Boolean(
    resolveDigitalBulldogsApiKey({
      DIGITAL_BULLDOGS_API_KEY: process.env.DIGITAL_BULLDOGS_API_KEY,
    })
  )
  if (!configured) {
    throw AppError.unavailable([
      {
        path: "DIGITAL_BULLDOGS_API_KEY",
        message: "Digital Bulldogs API key is not configured",
      },
    ])
  }

  await enqueueDigitalBulldogsSeedSync(getSyncQueue(), {
    trigger: "manual",
    requestId: getRequestId(),
  })

  return jsonForRole(session.role, {
    queued: true,
    configured: true,
  })
}

export const GET = handler(handleGet)
export const POST = handler(handlePost)
