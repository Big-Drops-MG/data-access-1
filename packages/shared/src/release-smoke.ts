import { createHash, createHmac, randomBytes } from "node:crypto"

import { seedAccount } from "@workspace/db"
import type { Database } from "@workspace/db/client"
import { and, asc, eq } from "drizzle-orm"
import { z } from "zod"

import { maskEmail } from "./email.js"
import { emailSchema, uuidSchema } from "./schemas.js"

export const RELEASE_SMOKE_WAIT_MS = 60_000
export const RELEASE_SMOKE_POLL_MS = 2_000

const REQUEST_TIMEOUT_MS = 15_000
const READY_PATH = "/api/ready"
const SEND_PATH = "/api/ext/emails/send"

export const SMOKE_EMAIL_TYPES = [
  "thank_you",
  "feedback_request",
  "engagement",
] as const

export type SmokeEmailType = (typeof SMOKE_EMAIL_TYPES)[number]

export const SMOKE_FAILURE_EVENTS = [
  "bounce_hard",
  "bounce_soft",
  "complaint",
  "reject",
] as const

export type SmokeFailureEvent = (typeof SMOKE_FAILURE_EVENTS)[number]
export type SmokeObservedEvent = "delivered" | SmokeFailureEvent

const emailTypeSchema = z.enum(SMOKE_EMAIL_TYPES)

const mergeTagNameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)

const mergeValueSchema = z.union([
  z.string().max(2_000),
  z.number().finite(),
  z.boolean(),
])

const mergeDataSchema = z
  .record(mergeTagNameSchema, mergeValueSchema)
  .refine((data) => Object.keys(data).length <= 50, {
    message: "At most 50 keys",
  })

export type SmokeMergeData = z.infer<typeof mergeDataSchema>

export type ReleaseSmokeConfig = {
  baseUrl: string
  apiKeyId: string
  apiSecret: string
  emailType: SmokeEmailType
  seedAddress?: string
  offerId?: string
  mergeData?: SmokeMergeData
  waitMs: number
  pollMs: number
}

export type ReleaseSmokeResult = {
  ok: true
  ready: true
  message_id: string
  seed: string
  email_type: SmokeEmailType
  event_type: "delivered"
  waited_ms: number
}

export type ReleaseSmokeDeps = {
  fetch: typeof fetch
  loadSeedAddress: (preferred?: string) => Promise<string>
  lookupDelivery: (messageId: string) => Promise<SmokeObservedEvent | null>
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  idempotencyKey?: () => string
}

export function readReleaseSmokeConfig(
  env: NodeJS.ProcessEnv,
  timing: { waitMs?: number; pollMs?: number } = {}
): ReleaseSmokeConfig {
  const missing = [
    "SMOKE_BASE_URL",
    "SMOKE_API_KEY_ID",
    "SMOKE_API_SECRET",
  ].filter((name) => !env[name]?.trim())
  if (missing.length > 0) {
    throw new Error(
      `Missing ${missing.join(", ")}. Required: SMOKE_BASE_URL, SMOKE_API_KEY_ID, SMOKE_API_SECRET. Optional: SMOKE_EMAIL_TYPE (default thank_you), SMOKE_SEED_ADDRESS, SMOKE_OFFER_ID, SMOKE_MERGE_JSON. DATABASE_URL and CLICKHOUSE_URL are also required.`
    )
  }

  const baseUrl = parseBaseUrl(env.SMOKE_BASE_URL ?? "")
  const apiKeyId = parseUuid(env.SMOKE_API_KEY_ID ?? "", "SMOKE_API_KEY_ID")
  const apiSecret = (env.SMOKE_API_SECRET ?? "").trim()
  const emailType = parseEmailType(env.SMOKE_EMAIL_TYPE)
  const seedAddress = parseOptionalEmail(env.SMOKE_SEED_ADDRESS)
  const offerId = parseOptionalUuid(env.SMOKE_OFFER_ID, "SMOKE_OFFER_ID")
  const mergeData = parseMergeData(env.SMOKE_MERGE_JSON)

  return {
    baseUrl,
    apiKeyId,
    apiSecret,
    emailType,
    ...(seedAddress ? { seedAddress } : {}),
    ...(offerId ? { offerId } : {}),
    ...(mergeData ? { mergeData } : {}),
    waitMs: timing.waitMs ?? RELEASE_SMOKE_WAIT_MS,
    pollMs: timing.pollMs ?? RELEASE_SMOKE_POLL_MS,
  }
}

export async function loadActiveSeedAddress(
  db: Database,
  preferred?: string
): Promise<string> {
  const preferredEmail = preferred ? emailSchema.parse(preferred) : undefined
  const filters = [eq(seedAccount.status, "active")]
  if (preferredEmail) {
    filters.push(eq(seedAccount.address, preferredEmail))
  }

  const [row] = await db
    .select({ address: seedAccount.address })
    .from(seedAccount)
    .where(and(...filters))
    .orderBy(asc(seedAccount.createdAt))
    .limit(1)

  if (!row) {
    throw new Error(
      preferredEmail
        ? `No active seed account matches ${maskEmail(preferredEmail)}`
        : "No active seed account"
    )
  }

  const parsed = emailSchema.safeParse(row.address)
  if (!parsed.success) {
    throw new Error("Active seed account address is not a valid email")
  }
  return parsed.data
}

export function classifySmokeEvent(
  eventType: string | undefined
): SmokeObservedEvent | null {
  if (eventType === "delivered") {
    return "delivered"
  }
  if (isSmokeFailureEvent(eventType)) {
    return eventType
  }
  return null
}

export async function runReleaseSmoke(
  config: ReleaseSmokeConfig,
  deps: ReleaseSmokeDeps
): Promise<ReleaseSmokeResult> {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? delay
  await assertReady(config.baseUrl, deps.fetch)

  const seedAddress = await deps.loadSeedAddress(config.seedAddress)
  const idempotencyKey =
    deps.idempotencyKey?.() ??
    `release-smoke-${now()}-${randomBytes(4).toString("hex")}`
  const messageId = await sendSmokeEmail(
    config,
    seedAddress,
    idempotencyKey,
    deps.fetch
  )

  const started = now()
  const deadline = started + config.waitMs
  for (;;) {
    const event = await deps.lookupDelivery(messageId)
    if (event === "delivered") {
      return {
        ok: true,
        ready: true,
        message_id: messageId,
        seed: maskEmail(seedAddress),
        email_type: config.emailType,
        event_type: "delivered",
        waited_ms: now() - started,
      }
    }
    if (event) {
      throw new Error(`Delivery failed for message ${messageId}: ${event}`)
    }
    if (now() >= deadline) {
      throw new Error(
        `No delivered event for message ${messageId} within ${config.waitMs}ms`
      )
    }
    await sleep(Math.min(config.pollMs, deadline - now()))
  }
}

async function assertReady(
  baseUrl: string,
  fetchImpl: typeof fetch
): Promise<void> {
  let response: Response
  try {
    response = await fetchImpl(endpoint(baseUrl, READY_PATH), {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    throw new Error(`Readiness check failed: ${errorMessage(error)}`, {
      cause: error,
    })
  }

  const body = await response.text()
  if (response.status !== 200) {
    throw new Error(
      `Readiness check failed: ${httpDetail(response.status, body)}`
    )
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(body) as unknown
  } catch {
    throw new Error("Readiness check failed: HTTP 200 body was not JSON")
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("ok" in parsed) ||
    parsed.ok !== true
  ) {
    throw new Error('Readiness check failed: HTTP 200 body was not {"ok":true}')
  }
}

async function sendSmokeEmail(
  config: ReleaseSmokeConfig,
  to: string,
  idempotencyKey: string,
  fetchImpl: typeof fetch
): Promise<string> {
  const payload: Record<string, unknown> = {
    to,
    email_type: config.emailType,
    idempotency_key: idempotencyKey,
    external_user_id: "release-smoke",
  }
  if (config.offerId) {
    payload.offer_id = config.offerId
  }
  if (config.mergeData) {
    payload.merge_data = config.mergeData
  }
  const body = JSON.stringify(payload)
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = signMachineRequest({
    secret: config.apiSecret,
    timestamp,
    method: "POST",
    pathWithQuery: SEND_PATH,
    body,
  })

  let response: Response
  try {
    response = await fetchImpl(endpoint(config.baseUrl, SEND_PATH), {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        "content-type": "application/json",
        "x-key-id": config.apiKeyId,
        "x-timestamp": timestamp,
        "x-signature": signature,
        "x-request-id": idempotencyKey,
      },
      body,
    })
  } catch (error) {
    throw new Error(`Test send failed: ${errorMessage(error)}`, {
      cause: error,
    })
  }

  const text = await response.text()
  if (response.status !== 202) {
    throw new Error(`Test send failed: ${httpDetail(response.status, text)}`)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    throw new Error("Test send failed: HTTP 202 body was not JSON")
  }

  if (!parsed || typeof parsed !== "object") {
    throw new Error("Test send failed: HTTP 202 body was not a message")
  }

  const record = parsed as { message_id?: unknown; status?: unknown }
  const messageId = uuidSchema.safeParse(record.message_id)
  if (!messageId.success || record.status !== "queued") {
    throw new Error(
      `Test send failed: HTTP 202 body was not a queued message (${text.slice(0, 500)})`
    )
  }
  return messageId.data
}

function signMachineRequest(input: {
  secret: string
  timestamp: string
  method: string
  pathWithQuery: string
  body: string
}): string {
  const payload = [
    input.timestamp,
    input.method.toUpperCase(),
    input.pathWithQuery,
    createHash("sha256").update(input.body).digest("hex"),
  ].join(".")
  return createHmac("sha256", input.secret).update(payload).digest("hex")
}

function parseBaseUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error("SMOKE_BASE_URL must be an http(s) origin")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("SMOKE_BASE_URL must be an http(s) origin")
  }
  if (url.username || url.password) {
    throw new Error("SMOKE_BASE_URL must not include credentials")
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error(
      "SMOKE_BASE_URL must be an origin with no path, query, or hash"
    )
  }
  return url.origin
}

function parseEmailType(value: string | undefined): SmokeEmailType {
  const raw = value?.trim()
  if (!raw) {
    return "thank_you"
  }
  const parsed = emailTypeSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error(
      `SMOKE_EMAIL_TYPE must be one of ${SMOKE_EMAIL_TYPES.join(", ")}`
    )
  }
  return parsed.data
}

function parseOptionalEmail(value: string | undefined): string | undefined {
  const raw = value?.trim()
  if (!raw) {
    return undefined
  }
  const parsed = emailSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error("SMOKE_SEED_ADDRESS is not a valid email")
  }
  return parsed.data
}

function parseUuid(value: string, name: string): string {
  const parsed = uuidSchema.safeParse(value.trim())
  if (!parsed.success) {
    throw new Error(`${name} must be a UUID v7`)
  }
  return parsed.data
}

function parseOptionalUuid(
  value: string | undefined,
  name: string
): string | undefined {
  const raw = value?.trim()
  if (!raw) {
    return undefined
  }
  return parseUuid(raw, name)
}

function parseMergeData(value: string | undefined): SmokeMergeData | undefined {
  const raw = value?.trim()
  if (!raw) {
    return undefined
  }
  let json: unknown
  try {
    json = JSON.parse(raw) as unknown
  } catch {
    throw new Error("SMOKE_MERGE_JSON must be a JSON object")
  }
  const parsed = mergeDataSchema.safeParse(json)
  if (!parsed.success) {
    throw new Error("SMOKE_MERGE_JSON must be a flat merge-data object")
  }
  return parsed.data
}

function endpoint(baseUrl: string, path: string): string {
  return new URL(path, `${baseUrl}/`).toString()
}

function httpDetail(status: number, body: string): string {
  const trimmed = body.trim()
  if (!trimmed) {
    return `HTTP ${status}`
  }
  return `HTTP ${status}: ${trimmed.slice(0, 500)}`
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  return String(error)
}

function isSmokeFailureEvent(
  value: string | undefined
): value is SmokeFailureEvent {
  return SMOKE_FAILURE_EVENTS.some((event) => event === value)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}
