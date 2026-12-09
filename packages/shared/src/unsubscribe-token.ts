import { createHmac, timingSafeEqual } from "node:crypto"

import { uuidSchema } from "./schemas.js"

const TOKEN_VERSION = "v1"
const OFFER_TOKEN_VERSION = "v2"

/** Hub unsubscribe tokens remain valid for 180 days after issue (SD#9.6 / SD#10.5). */
export const UNSUBSCRIBE_TOKEN_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000

export class UnsubscribeTokenError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "UnsubscribeTokenError"
  }
}

export type OfferUnsubscribeTokenPayload = {
  recipientId: string
  offerId: string
  sendId: string | null
}

export type UnsubscribeTokenVerification =
  | {
      status: "valid"
      version?: "v1"
      messageId: string
      issuedAt: Date
    }
  | {
      status: "valid"
      version: "v2"
      recipientId: string
      offerId: string
      sendId: string | null
      issuedAt: Date
    }
  | {
      status: "expired"
      version?: "v1"
      messageId: string
      issuedAt: Date
    }
  | {
      status: "expired"
      version: "v2"
      recipientId: string
      offerId: string
      sendId: string | null
      issuedAt: Date
    }
  | { status: "invalid" }

export function signOfferUnsubscribeToken(
  secret: string,
  payload: OfferUnsubscribeTokenPayload,
  options: { now?: Date } = {}
): string {
  const recipientId = canonicalUuid(
    payload.recipientId,
    "Invalid recipient id for unsubscribe token"
  )
  const offerId = canonicalUuid(
    payload.offerId,
    "Invalid offer id for unsubscribe token"
  )
  const sendId =
    payload.sendId == null
      ? null
      : canonicalUuid(payload.sendId, "Invalid send id for unsubscribe token")
  const issuedAt = options.now ?? new Date()
  const iat = Math.floor(issuedAt.getTime() / 1000)
  const encoded = Buffer.from(
    JSON.stringify({ r: recipientId, o: offerId, s: sendId, i: iat }),
    "utf8"
  ).toString("base64url")
  const body = `${OFFER_TOKEN_VERSION}.${encoded}`
  const mac = createHmac("sha256", secret).update(body).digest("base64url")
  return `${body}.${mac}`
}

export function buildOfferUnsubscribeUrl(input: {
  origin: string | undefined
  secret: string | undefined
  recipientId: string
  offerId: string
  sendId: string | null
  path?: "unsubscribe" | "api/u"
  now?: Date
}): string {
  const origin = input.origin?.trim().replace(/\/+$/, "") ?? ""
  const secret = input.secret?.trim() ?? ""
  if (origin === "" || secret === "") {
    throw new UnsubscribeTokenError(
      "Hub unsubscribe origin or secret is not configured"
    )
  }
  let parsed: URL
  try {
    parsed = new URL(origin)
  } catch {
    throw new UnsubscribeTokenError(
      "Hub unsubscribe origin must be an http(s) URL"
    )
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UnsubscribeTokenError(
      "Hub unsubscribe origin must be an http(s) URL"
    )
  }
  const token = signOfferUnsubscribeToken(
    secret,
    {
      recipientId: input.recipientId,
      offerId: input.offerId,
      sendId: input.sendId,
    },
    { now: input.now }
  )
  const path = input.path ?? "unsubscribe"
  return `${parsed.origin}/${path}/${token}`
}

export function signUnsubscribeToken(
  secret: string,
  messageId: string,
  options: { now?: Date } = {}
): string {
  const id = canonicalMessageId(messageId)
  const issuedAt = options.now ?? new Date()
  const iat = String(Math.floor(issuedAt.getTime() / 1000))
  const payload = `${TOKEN_VERSION}.${id}.${iat}`
  const mac = createHmac("sha256", secret).update(payload).digest("base64url")
  return `${payload}.${mac}`
}

/**
 * Verify an HMAC unsubscribe token. Tries each secret (current then previous)
 * so rotation can overlap. Tampered / malformed → `invalid`; age over 180 days
 * → `expired` (message id still returned for logging).
 */
export function verifyUnsubscribeToken(
  secrets: string | readonly (string | undefined | null)[],
  token: string,
  options: { now?: Date; maxAgeMs?: number } = {}
): UnsubscribeTokenVerification {
  const parts = token.split(".")
  if (parts.length === 3 && parts[0] === OFFER_TOKEN_VERSION) {
    return verifyOfferToken(secrets, parts[1] ?? "", parts[2] ?? "", options)
  }
  if (parts.length !== 4 || parts[0] !== TOKEN_VERSION) {
    return { status: "invalid" }
  }
  const messageId = parts[1]
  const iatRaw = parts[2]
  const mac = parts[3]
  if (
    !messageId ||
    !iatRaw ||
    !mac ||
    !uuidSchema.safeParse(messageId).success ||
    !/^[1-9]\d*$/.test(iatRaw)
  ) {
    return { status: "invalid" }
  }

  const issuedAtSec = Number(iatRaw)
  if (!Number.isSafeInteger(issuedAtSec)) {
    return { status: "invalid" }
  }
  const issuedAt = new Date(issuedAtSec * 1000)
  if (Number.isNaN(issuedAt.getTime())) {
    return { status: "invalid" }
  }

  const payload = `${TOKEN_VERSION}.${messageId}.${iatRaw}`
  const candidates = normalizeSecrets(secrets)
  if (candidates.length === 0) {
    return { status: "invalid" }
  }

  let matched = false
  for (const secret of candidates) {
    const expected = createHmac("sha256", secret)
      .update(payload)
      .digest("base64url")
    const expectedBytes = Buffer.from(expected)
    const actualBytes = Buffer.from(mac)
    if (
      expectedBytes.length === actualBytes.length &&
      timingSafeEqual(expectedBytes, actualBytes)
    ) {
      matched = true
      break
    }
  }
  if (!matched) {
    return { status: "invalid" }
  }

  const now = options.now ?? new Date()
  const maxAgeMs = options.maxAgeMs ?? UNSUBSCRIBE_TOKEN_MAX_AGE_MS
  if (
    issuedAt.getTime() > now.getTime() + 60_000 ||
    now.getTime() - issuedAt.getTime() > maxAgeMs
  ) {
    return { status: "expired", messageId, issuedAt }
  }
  return { status: "valid", messageId, issuedAt }
}

export function buildUnsubscribeUrl(input: {
  origin: string | undefined
  secret: string | undefined
  messageId: string
  /** Footer / confirm page by default; one-click uses `/api/u`. */
  path?: "unsubscribe" | "api/u"
  now?: Date
}): string {
  const origin = input.origin?.trim().replace(/\/+$/, "") ?? ""
  const secret = input.secret?.trim() ?? ""
  if (origin === "" || secret === "") {
    throw new UnsubscribeTokenError(
      "Hub unsubscribe origin or secret is not configured"
    )
  }
  let parsed: URL
  try {
    parsed = new URL(origin)
  } catch {
    throw new UnsubscribeTokenError(
      "Hub unsubscribe origin must be an http(s) URL"
    )
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UnsubscribeTokenError(
      "Hub unsubscribe origin must be an http(s) URL"
    )
  }
  const token = signUnsubscribeToken(secret, input.messageId, {
    now: input.now,
  })
  const path = input.path ?? "unsubscribe"
  return `${parsed.origin}/${path}/${token}`
}

function normalizeSecrets(
  secrets: string | readonly (string | undefined | null)[]
): string[] {
  const list = typeof secrets === "string" ? [secrets] : secrets
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of list) {
    const trimmed = value?.trim() ?? ""
    if (trimmed === "" || seen.has(trimmed)) {
      continue
    }
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

function canonicalMessageId(messageId: string): string {
  return canonicalUuid(messageId, "Invalid message id for unsubscribe token")
}

function canonicalUuid(value: string, errorMessage: string): string {
  const parsed = uuidSchema.safeParse(value)
  if (!parsed.success) {
    throw new UnsubscribeTokenError(errorMessage)
  }
  return parsed.data
}

function verifyOfferToken(
  secrets: string | readonly (string | undefined | null)[],
  encoded: string,
  mac: string,
  options: { now?: Date; maxAgeMs?: number }
): UnsubscribeTokenVerification {
  if (!encoded || !mac) {
    return { status: "invalid" }
  }

  const candidates = normalizeSecrets(secrets)
  if (candidates.length === 0) {
    return { status: "invalid" }
  }

  const body = `${OFFER_TOKEN_VERSION}.${encoded}`
  let matched = false
  for (const secret of candidates) {
    const expected = createHmac("sha256", secret)
      .update(body)
      .digest("base64url")
    const expectedBytes = Buffer.from(expected)
    const actualBytes = Buffer.from(mac)
    if (
      expectedBytes.length === actualBytes.length &&
      timingSafeEqual(expectedBytes, actualBytes)
    ) {
      matched = true
      break
    }
  }
  if (!matched) {
    return { status: "invalid" }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"))
  } catch {
    return { status: "invalid" }
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { status: "invalid" }
  }
  const obj = parsed as Record<string, unknown>
  const recipientId = typeof obj.r === "string" ? obj.r : ""
  const offerId = typeof obj.o === "string" ? obj.o : ""
  const sendId =
    obj.s === null ? null : typeof obj.s === "string" ? obj.s : undefined
  const issuedAtSec = typeof obj.i === "number" ? obj.i : NaN
  if (
    !uuidSchema.safeParse(recipientId).success ||
    !uuidSchema.safeParse(offerId).success ||
    (sendId !== null && (!sendId || !uuidSchema.safeParse(sendId).success)) ||
    !Number.isSafeInteger(issuedAtSec) ||
    issuedAtSec <= 0
  ) {
    return { status: "invalid" }
  }

  const issuedAt = new Date(issuedAtSec * 1000)
  if (Number.isNaN(issuedAt.getTime())) {
    return { status: "invalid" }
  }

  const now = options.now ?? new Date()
  const maxAgeMs = options.maxAgeMs ?? UNSUBSCRIBE_TOKEN_MAX_AGE_MS
  if (
    issuedAt.getTime() > now.getTime() + 60_000 ||
    now.getTime() - issuedAt.getTime() > maxAgeMs
  ) {
    return {
      status: "expired",
      version: "v2",
      recipientId,
      offerId,
      sendId,
      issuedAt,
    }
  }
  return {
    status: "valid",
    version: "v2",
    recipientId,
    offerId,
    sendId,
    issuedAt,
  }
}
