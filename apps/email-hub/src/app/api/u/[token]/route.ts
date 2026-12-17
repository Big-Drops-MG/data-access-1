import { NextResponse } from "next/server"
import { getDb } from "@workspace/db/client"
import { getRequestId } from "@workspace/logger"
import {
  applyOfferUnsubscribe,
  applyUnsubscribe,
  AppError,
  enqueueOptizmoPushOptoutJob,
  isOptizmoPushEnabled,
  loadServerEnv,
  matchUnsubscribeEmail,
  parseUnsubscribeRequestBody,
  verifyUnsubscribeToken,
} from "@workspace/shared"

import { readClientIp } from "@/lib/auth/machine-hmac"
import { handler } from "@/lib/handler"
import { getOptizmoPushQueue } from "@/lib/sync-queue"
import { enqueueHubUnsubscribeEvent } from "@/lib/unsubscribe-event"
import { consumeUnsubscribeRateLimitFromEnv } from "@/lib/unsubscribe-rate-limit"

type RouteContext = { params: Promise<{ token: string }> }

/** Mail scanners prefetch links; GET must be a fast no-op. */
async function handleGet(): Promise<NextResponse> {
  return NextResponse.json({ ok: true })
}

async function handlePost(
  request: Request,
  context: RouteContext
): Promise<NextResponse> {
  const ip = readClientIp(request) ?? "unknown"
  const rate = await consumeUnsubscribeRateLimitFromEnv(ip)
  if (rate === "unavailable") {
    throw AppError.unavailable()
  }
  if (rate === "limited") {
    throw AppError.rateLimited()
  }

  const { token } = await context.params
  const env = loadServerEnv("web")
  const verification = verifyUnsubscribeToken(
    [env.UNSUBSCRIBE_TOKEN_SECRET, env.UNSUBSCRIBE_TOKEN_SECRET_PREVIOUS],
    token
  )
  if (verification.status === "invalid") {
    throw AppError.notFound()
  }
  if (verification.status === "expired") {
    throw AppError.gone()
  }

  const rawBody = await request.text()
  let parsed: ReturnType<typeof parseUnsubscribeRequestBody>
  try {
    parsed = parseUnsubscribeRequestBody(rawBody)
  } catch {
    throw AppError.badRequest([
      { path: "body", message: "Invalid unsubscribe body" },
    ])
  }

  const emailMatch = await matchUnsubscribeEmail(
    getDb(),
    verification,
    parsed.email
  )
  if (emailMatch === "not_found") {
    throw AppError.notFound()
  }
  if (emailMatch === "mismatch") {
    throw AppError.badRequest([
      {
        path: "email",
        message: "Email does not match this unsubscribe link",
      },
    ])
  }

  if (verification.version === "v2") {
    const db = getDb()
    const requestId = getRequestId()
    const userAgent = request.headers.get("user-agent")
    const result = await applyOfferUnsubscribe(db, {
      recipientId: verification.recipientId,
      offerId: verification.offerId,
      sendId: verification.sendId,
      requestId,
      ip,
      userAgent,
    })
    if (result.status === "not_found") {
      throw AppError.notFound()
    }
    if (
      result.created &&
      result.suppressionEntryId &&
      isOptizmoPushEnabled(env)
    ) {
      const queue = getOptizmoPushQueue()
      await enqueueOptizmoPushOptoutJob(
        queue,
        {
          suppressionEntryId: result.suppressionEntryId,
          offerId: result.offerId,
          recipientId: result.recipientId,
        },
        env
      )
    }
    if (result.created) {
      await enqueueHubUnsubscribeEvent(db, {
        target: {
          kind: "offer",
          recipientId: verification.recipientId,
          offerId: verification.offerId,
          sendId: verification.sendId,
        },
        userAgent,
        requestId,
      }).catch(() => undefined)
    }
    return NextResponse.json({ ok: true, scope: "offer" })
  }

  const db = getDb()
  const requestId = getRequestId()
  const userAgent = request.headers.get("user-agent")
  const result = await applyUnsubscribe(db, {
    messageId: verification.messageId,
    scope: parsed.scope,
    categoryKeys: parsed.categoryKeys,
    requestId,
    ip,
    userAgent,
  })
  if (result.status === "not_found") {
    throw AppError.notFound()
  }

  await enqueueHubUnsubscribeEvent(db, {
    target: { kind: "message", messageId: verification.messageId },
    userAgent,
    requestId,
  }).catch(() => undefined)

  return NextResponse.json({ ok: true, scope: parsed.scope })
}

export const GET = handler(handleGet)
export const POST = handler(handlePost)
