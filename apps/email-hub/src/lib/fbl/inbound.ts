import { createHmac, timingSafeEqual } from "node:crypto"

import { fblMessages } from "@workspace/db"
import { getDb, type Database } from "@workspace/db/client"
import { getContextLogger } from "@workspace/logger"
import { enqueueFblParseJob } from "@workspace/shared"

import { getFblQueue } from "@/lib/fbl/queue"
import { processFblRawMail } from "@/lib/fbl/process"

export const FBL_INBOUND_MAX_SKEW_MS = 5 * 60_000

const TIMESTAMP_RE = /^\d+$/
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i

export type FblInboundInput = {
  timestamp: string | null
  signature: string | null
  body: Buffer
}

export type FblInboundDeps = {
  secret?: string
  now?: () => number
  insertRaw?: (raw: string) => Promise<string>
  enqueueParse?: (id: string) => Promise<void>
  db?: Database
}

async function defaultInsertRaw(db: Database, raw: string): Promise<string> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(fblMessages)
      .values({ raw })
      .returning({ id: fblMessages.id })
    if (!row) throw new Error("Failed to persist inbound FBL message")

    // The existing provider reports and review queue share this mailbox.
    const headers = raw.split(/\r?\n\r?\n/, 1)[0] ?? ""
    if (/^content-type:\s*multipart\/report\b/im.test(headers)) {
      await processFblRawMail(Buffer.from(raw, "latin1"), tx)
    }
    return row.id
  })
}

export async function handleFblInbound(
  input: FblInboundInput,
  deps: FblInboundDeps = {}
): Promise<Response> {
  const logger = getContextLogger()
  const secret = (deps.secret ?? process.env.FBL_INBOUND_SECRET ?? "").trim()
  if (!secret) {
    logger.error(
      { event: "fbl.inbound.not_configured" },
      "FBL_INBOUND_SECRET is not configured"
    )
    return new Response("not configured", { status: 503 })
  }

  const ts = input.timestamp?.trim() ?? ""
  const sig = input.signature?.trim() ?? ""
  const nowMs = deps.now ? deps.now() : Date.now()

  if (!TIMESTAMP_RE.test(ts)) {
    logger.warn(
      { event: "fbl.inbound.rejected", reason: "stale" },
      "FBL inbound rejected"
    )
    return new Response("stale", { status: 401 })
  }

  const tsMs = Number(ts)
  if (
    !Number.isSafeInteger(tsMs) ||
    Math.abs(nowMs - tsMs) > FBL_INBOUND_MAX_SKEW_MS
  ) {
    logger.warn(
      { event: "fbl.inbound.rejected", reason: "stale" },
      "FBL inbound rejected"
    )
    return new Response("stale", { status: 401 })
  }

  if (!SHA256_HEX_RE.test(sig)) {
    logger.warn(
      { event: "fbl.inbound.rejected", reason: "bad_signature" },
      "FBL inbound rejected"
    )
    return new Response("bad signature", { status: 401 })
  }

  const expected = createHmac("sha256", secret)
    .update(`${ts}.`)
    .update(input.body)
    .digest()
  const given = Buffer.from(sig, "hex")

  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    logger.warn(
      { event: "fbl.inbound.rejected", reason: "bad_signature" },
      "FBL inbound rejected"
    )
    return new Response("bad signature", { status: 401 })
  }

  const insertRaw =
    deps.insertRaw ??
    ((raw: string) => defaultInsertRaw(deps.db ?? getDb(), raw))
  const enqueueParse =
    deps.enqueueParse ?? ((id: string) => enqueueFblParseJob(getFblQueue(), id))

  const id = await insertRaw(input.body.toString("latin1"))
  await enqueueParse(id)

  logger.info(
    { event: "fbl.inbound.accepted", message_id: id, bytes: input.body.length },
    "FBL inbound accepted"
  )

  return new Response("accepted", { status: 202 })
}
