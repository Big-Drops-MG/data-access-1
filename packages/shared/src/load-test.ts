import { createHash, createHmac, randomBytes } from "node:crypto"

import type { Queue } from "bullmq"
import { z } from "zod"

import { uuidSchema } from "./schemas.js"
import { BULLMQ_PREFIX, SEND_EMAIL_QUEUE_NAME } from "./send-email-queue.js"

export const LOAD_TEST_DEFAULT_RPS = 50
export const LOAD_TEST_DEFAULT_DURATION_MS = 600_000
export const LOAD_TEST_DRAIN_TIMEOUT_MS = 120_000
export const LOAD_TEST_DRAIN_POLL_MS = 2_000
export const LOAD_TEST_REQUEST_TIMEOUT_MS = 15_000
export const LOAD_TEST_P95_LIMIT_MS = 500
export const LOAD_TEST_MIN_CLIENTS_FOR_FULL_RATE = 6

const SEND_PATH = "/api/ext/emails/send"
const READY_PATH = "/api/ready"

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

export type LoadMergeData = z.infer<typeof mergeDataSchema>

export type LoadTestClient = {
  id: string
  secret: string
}

export type LoadTestConfig = {
  baseUrl: string
  clients: LoadTestClient[]
  redisUrl: string
  emailType: "thank_you" | "feedback_request" | "engagement"
  rps: number
  durationMs: number
  drainTimeoutMs: number
  drainPollMs: number
  offerId?: string
  mergeData?: LoadMergeData
  mailpitUrl?: string
  recipientDomain: string
  runId: string
}

export type LoadTestStatusCount = {
  queued202: number
  http200: number
  http4xx: number
  http429: number
  http5xx: number
  networkError: number
  timeout: number
  other: number
}

export type LoadQueueSnapshot = {
  waiting: number
  active: number
  delayed: number
  paused: number
  prioritized: number
  failed: number
  isPaused: boolean
}

export type LoadTestResult = {
  ok: boolean
  run_id: string
  scheduled: number
  completed: number
  target_rps: number
  achieved_rps: number
  duration_ms: number
  p95_ms: number | null
  statuses: LoadTestStatusCount
  peak_outstanding: number
  final_queue: LoadQueueSnapshot
  drain_ms: number | null
  validity: {
    enough_clients: boolean
    sustained_without_rate_limit: boolean
    all_scheduled_sent: boolean
  }
  gates: {
    p95_under_500ms: boolean
    no_5xx: boolean
    drain_within_120s: boolean
  }
  mailpit_canary_ok: boolean | null
}

export type LoadTestQueueObserver = {
  getSnapshot: () => Promise<LoadQueueSnapshot>
  close: () => Promise<void>
}

export type LoadTestDeps = {
  fetch: typeof fetch
  createQueueObserver: (redisUrl: string) => LoadTestQueueObserver
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  checkMailpitCanary?: (input: {
    mailpitUrl: string
    runId: string
    to: string
  }) => Promise<boolean>
}

export function signMachineRequest(input: {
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

export function percentileNearestRank(
  sortedAscending: readonly number[],
  percentile: number
): number | null {
  if (sortedAscending.length === 0) {
    return null
  }
  if (percentile <= 0) {
    return sortedAscending[0] ?? null
  }
  if (percentile >= 100) {
    return sortedAscending[sortedAscending.length - 1] ?? null
  }
  const rank = Math.ceil((percentile / 100) * sortedAscending.length)
  const index = Math.min(sortedAscending.length - 1, Math.max(0, rank - 1))
  return sortedAscending[index] ?? null
}

export function scheduleArrivalOffsetsMs(
  rps: number,
  durationMs: number
): number[] {
  if (!Number.isFinite(rps) || rps <= 0) {
    throw new Error("rps must be a positive number")
  }
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Error("durationMs must be a positive number")
  }
  const intervalMs = 1000 / rps
  const count = Math.floor((durationMs * rps) / 1000)
  const offsets: number[] = []
  for (let i = 0; i < count; i += 1) {
    offsets.push(Math.round(i * intervalMs))
  }
  return offsets
}

export function readLoadTestConfig(
  env: NodeJS.ProcessEnv,
  argv: string[] = []
): LoadTestConfig & { preflightOnly: boolean } {
  const preflightOnly = argv.includes("--preflight")
  const missing = ["LOAD_BASE_URL", "LOAD_CLIENTS_JSON", "REDIS_URL"].filter(
    (name) => !env[name]?.trim()
  )
  if (missing.length > 0) {
    throw new Error(
      `Missing ${missing.join(", ")}. Required: LOAD_BASE_URL, LOAD_CLIENTS_JSON, REDIS_URL. Optional: LOAD_EMAIL_TYPE, LOAD_RPS, LOAD_DURATION_MS, LOAD_OFFER_ID, LOAD_MERGE_JSON, LOAD_MAILPIT_URL, LOAD_RECIPIENT_DOMAIN, LOAD_RUN_ID.`
    )
  }

  const baseUrl = parseBaseUrl(env.LOAD_BASE_URL ?? "")
  const clients = parseClientsJson(env.LOAD_CLIENTS_JSON ?? "")
  const redisUrl = (env.REDIS_URL ?? "").trim()
  if (!redisUrl) {
    throw new Error("REDIS_URL is required")
  }

  const emailType = parseEmailType(env.LOAD_EMAIL_TYPE)
  const rps = parsePositiveNumber(
    env.LOAD_RPS,
    LOAD_TEST_DEFAULT_RPS,
    "LOAD_RPS"
  )
  const durationMs = parsePositiveNumber(
    env.LOAD_DURATION_MS,
    LOAD_TEST_DEFAULT_DURATION_MS,
    "LOAD_DURATION_MS"
  )
  const offerId = parseOptionalUuid(env.LOAD_OFFER_ID, "LOAD_OFFER_ID")
  const mergeData = parseMergeData(env.LOAD_MERGE_JSON)
  const mailpitUrl = parseOptionalHttpOrigin(env.LOAD_MAILPIT_URL)
  const recipientDomain = (env.LOAD_RECIPIENT_DOMAIN ?? "loadtest.local")
    .trim()
    .toLowerCase()
  if (!recipientDomain.includes(".")) {
    throw new Error("LOAD_RECIPIENT_DOMAIN must be a domain name")
  }
  const runId =
    env.LOAD_RUN_ID?.trim() ||
    `lt-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}`

  return {
    baseUrl,
    clients,
    redisUrl,
    emailType,
    rps,
    durationMs,
    drainTimeoutMs: LOAD_TEST_DRAIN_TIMEOUT_MS,
    drainPollMs: LOAD_TEST_DRAIN_POLL_MS,
    ...(offerId ? { offerId } : {}),
    ...(mergeData ? { mergeData } : {}),
    ...(mailpitUrl ? { mailpitUrl } : {}),
    recipientDomain,
    runId,
    preflightOnly,
  }
}

export function createBullmqLoadQueueObserver(
  redisUrl: string
): LoadTestQueueObserver {
  let queuePromise: Promise<Queue> | undefined

  async function getQueue(): Promise<Queue> {
    if (!queuePromise) {
      queuePromise = import("bullmq").then(({ Queue: BullQueue }) => {
        return new BullQueue(SEND_EMAIL_QUEUE_NAME, {
          connection: { url: redisUrl, maxRetriesPerRequest: null },
          prefix: BULLMQ_PREFIX,
        })
      })
    }
    return queuePromise
  }

  return {
    async getSnapshot() {
      const queue = await getQueue()
      const [counts, isPaused] = await Promise.all([
        queue.getJobCounts(
          "waiting",
          "active",
          "delayed",
          "paused",
          "prioritized",
          "failed"
        ),
        queue.isPaused(),
      ])
      return {
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        delayed: counts.delayed ?? 0,
        paused: counts.paused ?? 0,
        prioritized: counts.prioritized ?? 0,
        failed: counts.failed ?? 0,
        isPaused,
      }
    },
    async close() {
      if (!queuePromise) {
        return
      }
      const queue = await queuePromise
      await queue.close()
    },
  }
}

export async function runLoadTestPreflight(
  config: LoadTestConfig,
  deps: LoadTestDeps
): Promise<{
  ready: true
  sample_message_id: string
  queue: LoadQueueSnapshot
}> {
  await assertReady(config.baseUrl, deps.fetch)
  const observer = deps.createQueueObserver(config.redisUrl)
  try {
    const queue = await observer.getSnapshot()
    if (queue.isPaused) {
      throw new Error("send-email queue is paused")
    }
    const outstanding = outstandingJobs(queue)
    if (outstanding > 0) {
      throw new Error(
        `send-email queue is not idle (outstanding=${outstanding})`
      )
    }
    const client = config.clients[0]
    if (!client) {
      throw new Error("LOAD_CLIENTS_JSON must include at least one client")
    }
    const to = recipientAddress(config, 0)
    const result = await sendOne(
      config,
      deps.fetch,
      client,
      to,
      `${config.runId}-preflight`
    )
    if (result.kind !== "queued202") {
      const status =
        "status" in result && typeof result.status === "number"
          ? String(result.status)
          : "n/a"
      throw new Error(`Preflight send failed: ${result.kind} status=${status}`)
    }
    return {
      ready: true,
      sample_message_id: result.messageId,
      queue,
    }
  } finally {
    await observer.close()
  }
}

export async function runLoadTest(
  config: LoadTestConfig,
  deps: LoadTestDeps
): Promise<LoadTestResult> {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? delay
  await assertReady(config.baseUrl, deps.fetch)

  const observer = deps.createQueueObserver(config.redisUrl)
  const latencies: number[] = []
  const statuses: LoadTestStatusCount = {
    queued202: 0,
    http200: 0,
    http4xx: 0,
    http429: 0,
    http5xx: 0,
    networkError: 0,
    timeout: 0,
    other: 0,
  }
  let peakOutstanding = 0
  let inFlight = 0
  let canaryTo: string | null = null

  try {
    const baseline = await observer.getSnapshot()
    if (baseline.isPaused) {
      throw new Error("send-email queue is paused")
    }

    const offsets = scheduleArrivalOffsetsMs(config.rps, config.durationMs)
    const start = now()
    const tasks: Promise<void>[] = []

    for (let i = 0; i < offsets.length; i += 1) {
      const offset = offsets[i] ?? 0
      const client = config.clients[i % config.clients.length]
      if (!client) {
        throw new Error("LOAD_CLIENTS_JSON must include at least one client")
      }
      const to = recipientAddress(config, i)
      if (i === 0) {
        canaryTo = to
      }
      const idempotencyKey = `${config.runId}-${i}`
      tasks.push(
        (async () => {
          const waitMs = start + offset - now()
          if (waitMs > 0) {
            await sleep(waitMs)
          }
          inFlight += 1
          peakOutstanding = Math.max(peakOutstanding, inFlight)
          const begun = now()
          try {
            const result = await sendOne(
              config,
              deps.fetch,
              client,
              to,
              idempotencyKey
            )
            latencies.push(Math.max(0, now() - begun))
            bumpStatus(statuses, result)
          } finally {
            inFlight -= 1
          }
        })()
      )
    }

    await Promise.all(tasks)
    const completedAt = now()
    const durationMs = Math.max(1, completedAt - start)

    const drainStarted = completedAt
    let drainMs: number | null = null
    let finalQueue = await observer.getSnapshot()
    while (now() - drainStarted <= config.drainTimeoutMs) {
      finalQueue = await observer.getSnapshot()
      if (!finalQueue.isPaused && outstandingJobs(finalQueue) === 0) {
        drainMs = now() - drainStarted
        break
      }
      await sleep(config.drainPollMs)
    }
    if (drainMs === null) {
      finalQueue = await observer.getSnapshot()
    }

    const sorted = [...latencies].sort((a, b) => a - b)
    const p95 = percentileNearestRank(sorted, 95)
    const scheduled = offsets.length
    const completed =
      statuses.queued202 +
      statuses.http200 +
      statuses.http4xx +
      statuses.http429 +
      statuses.http5xx +
      statuses.networkError +
      statuses.timeout +
      statuses.other
    const enoughClients =
      config.clients.length >= LOAD_TEST_MIN_CLIENTS_FOR_FULL_RATE
    const sustainedWithoutRateLimit = statuses.http429 === 0
    const allScheduledSent = completed === scheduled
    const gates = {
      p95_under_500ms: p95 !== null && p95 < LOAD_TEST_P95_LIMIT_MS,
      no_5xx: statuses.http5xx === 0,
      drain_within_120s: drainMs !== null && drainMs <= config.drainTimeoutMs,
    }
    const validity = {
      enough_clients: enoughClients,
      sustained_without_rate_limit: sustainedWithoutRateLimit,
      all_scheduled_sent: allScheduledSent,
    }

    let mailpitCanaryOk: boolean | null = null
    if (config.mailpitUrl && canaryTo && deps.checkMailpitCanary) {
      mailpitCanaryOk = await deps.checkMailpitCanary({
        mailpitUrl: config.mailpitUrl,
        runId: config.runId,
        to: canaryTo,
      })
    }

    const ok =
      validity.enough_clients &&
      validity.sustained_without_rate_limit &&
      validity.all_scheduled_sent &&
      gates.p95_under_500ms &&
      gates.no_5xx &&
      gates.drain_within_120s &&
      (mailpitCanaryOk === null || mailpitCanaryOk)

    return {
      ok,
      run_id: config.runId,
      scheduled,
      completed,
      target_rps: config.rps,
      achieved_rps: Number(((scheduled * 1000) / durationMs).toFixed(2)),
      duration_ms: durationMs,
      p95_ms: p95,
      statuses,
      peak_outstanding: peakOutstanding,
      final_queue: finalQueue,
      drain_ms: drainMs,
      validity,
      gates,
      mailpit_canary_ok: mailpitCanaryOk,
    }
  } finally {
    await observer.close()
  }
}

export async function checkMailpitCanary(input: {
  mailpitUrl: string
  runId: string
  to: string
  fetchImpl?: typeof fetch
}): Promise<boolean> {
  const fetchImpl = input.fetchImpl ?? globalThis.fetch
  const query = encodeURIComponent(`to:${input.to}`)
  try {
    const response = await fetchImpl(
      `${input.mailpitUrl.replace(/\/$/, "")}/api/v1/search?query=${query}`,
      { signal: AbortSignal.timeout(5_000) }
    )
    if (!response.ok) {
      return false
    }
    const body = (await response.json()) as {
      messages?: { To?: { Address?: string }[]; Subject?: string }[]
    }
    return (body.messages ?? []).some((message) =>
      (message.To ?? []).some(
        (entry) => entry.Address?.toLowerCase() === input.to.toLowerCase()
      )
    )
  } catch {
    return false
  }
}

type SendOutcome =
  | { kind: "queued202"; status: number; messageId: string }
  | { kind: "http200"; status: number }
  | { kind: "http429"; status: number }
  | { kind: "http4xx"; status: number }
  | { kind: "http5xx"; status: number }
  | { kind: "timeout" }
  | { kind: "networkError" }
  | { kind: "other"; status?: number }

async function sendOne(
  config: LoadTestConfig,
  fetchImpl: typeof fetch,
  client: LoadTestClient,
  to: string,
  idempotencyKey: string
): Promise<SendOutcome> {
  const payload: Record<string, unknown> = {
    to,
    email_type: config.emailType,
    idempotency_key: idempotencyKey,
    external_user_id: `load-${config.runId}`,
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
    secret: client.secret,
    timestamp,
    method: "POST",
    pathWithQuery: SEND_PATH,
    body,
  })

  let response: Response
  try {
    response = await fetchImpl(`${config.baseUrl}${SEND_PATH}`, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(LOAD_TEST_REQUEST_TIMEOUT_MS),
      headers: {
        "content-type": "application/json",
        "x-key-id": client.id,
        "x-timestamp": timestamp,
        "x-signature": signature,
        "x-request-id": idempotencyKey,
      },
      body,
    })
  } catch (error) {
    if (isTimeoutError(error)) {
      return { kind: "timeout" }
    }
    return { kind: "networkError" }
  }

  const status = response.status
  const text = await response.text().catch(() => "")
  if (status === 202) {
    try {
      const parsed = JSON.parse(text) as {
        message_id?: unknown
        status?: unknown
      }
      const messageId = uuidSchema.safeParse(parsed.message_id)
      if (messageId.success && parsed.status === "queued") {
        return { kind: "queued202", status, messageId: messageId.data }
      }
    } catch {
      return { kind: "other", status }
    }
    return { kind: "other", status }
  }
  if (status === 200) {
    return { kind: "http200", status }
  }
  if (status === 429) {
    return { kind: "http429", status }
  }
  if (status >= 500) {
    return { kind: "http5xx", status }
  }
  if (status >= 400) {
    return { kind: "http4xx", status }
  }
  return { kind: "other", status }
}

function bumpStatus(statuses: LoadTestStatusCount, result: SendOutcome): void {
  switch (result.kind) {
    case "queued202":
      statuses.queued202 += 1
      break
    case "http200":
      statuses.http200 += 1
      break
    case "http429":
      statuses.http429 += 1
      break
    case "http4xx":
      statuses.http4xx += 1
      break
    case "http5xx":
      statuses.http5xx += 1
      break
    case "timeout":
      statuses.timeout += 1
      break
    case "networkError":
      statuses.networkError += 1
      break
    default:
      statuses.other += 1
  }
}

function outstandingJobs(snapshot: LoadQueueSnapshot): number {
  return (
    snapshot.waiting +
    snapshot.active +
    snapshot.delayed +
    snapshot.paused +
    snapshot.prioritized
  )
}

function recipientAddress(config: LoadTestConfig, index: number): string {
  return `load.${config.runId}.${index}@${config.recipientDomain}`
}

async function assertReady(
  baseUrl: string,
  fetchImpl: typeof fetch
): Promise<void> {
  let response: Response
  try {
    response = await fetchImpl(`${baseUrl}${READY_PATH}`, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(LOAD_TEST_REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    throw new Error(`Readiness check failed: ${errorMessage(error)}`, {
      cause: error,
    })
  }
  const text = await response.text()
  if (response.status !== 200) {
    throw new Error(`Readiness check failed: HTTP ${response.status}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    throw new Error('Readiness check failed: body was not {"ok":true}')
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    (parsed as { ok?: unknown }).ok !== true
  ) {
    throw new Error('Readiness check failed: body was not {"ok":true}')
  }
}

function parseClientsJson(raw: string): LoadTestClient[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    throw new Error("LOAD_CLIENTS_JSON must be valid JSON")
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error("LOAD_CLIENTS_JSON must be a non-empty array")
  }
  return parsed.map((entry, index) => {
    if (!entry || typeof entry !== "object") {
      throw new Error(`LOAD_CLIENTS_JSON[${index}] must be an object`)
    }
    const record = entry as { id?: unknown; secret?: unknown }
    const id = uuidSchema.safeParse(record.id)
    if (!id.success) {
      throw new Error(`LOAD_CLIENTS_JSON[${index}].id must be a UUID`)
    }
    const secret = typeof record.secret === "string" ? record.secret.trim() : ""
    if (secret.length < 16) {
      throw new Error(
        `LOAD_CLIENTS_JSON[${index}].secret must be a non-empty secret`
      )
    }
    return { id: id.data, secret }
  })
}

function parseBaseUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error("LOAD_BASE_URL must be an http(s) origin")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("LOAD_BASE_URL must be an http(s) origin")
  }
  if (url.username || url.password) {
    throw new Error("LOAD_BASE_URL must not include credentials")
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new Error(
      "LOAD_BASE_URL must be an origin with no path, query, or hash"
    )
  }
  return url.origin
}

function parseOptionalHttpOrigin(
  value: string | undefined
): string | undefined {
  const raw = value?.trim()
  if (!raw) {
    return undefined
  }
  return parseBaseUrl(raw)
}

function parseEmailType(
  value: string | undefined
): LoadTestConfig["emailType"] {
  const raw = value?.trim() || "thank_you"
  if (
    raw === "thank_you" ||
    raw === "feedback_request" ||
    raw === "engagement"
  ) {
    return raw
  }
  throw new Error(
    "LOAD_EMAIL_TYPE must be thank_you, feedback_request, or engagement"
  )
}

function parsePositiveNumber(
  value: string | undefined,
  fallback: number,
  name: string
): number {
  if (!value?.trim()) {
    return fallback
  }
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive number`)
  }
  return parsed
}

function parseOptionalUuid(
  value: string | undefined,
  name: string
): string | undefined {
  const raw = value?.trim()
  if (!raw) {
    return undefined
  }
  const parsed = uuidSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error(`${name} must be a UUID`)
  }
  return parsed.data
}

function parseMergeData(value: string | undefined): LoadMergeData | undefined {
  const raw = value?.trim()
  if (!raw) {
    return undefined
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch {
    throw new Error("LOAD_MERGE_JSON must be a JSON object")
  }
  const result = mergeDataSchema.safeParse(parsed)
  if (!result.success) {
    throw new Error("LOAD_MERGE_JSON must be a flat merge-data object")
  }
  return result.data
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }
  return error.name === "TimeoutError" || /aborted|timeout/i.test(error.message)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}
