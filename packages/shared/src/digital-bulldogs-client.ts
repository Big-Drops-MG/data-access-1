import { parse } from "csv-parse/sync"
import { z } from "zod"

import { emailSchema } from "./schemas.js"
import { normaliseEmail } from "./email.js"

export const DIGITAL_BULLDOGS_DEFAULT_BASE_URL =
  "https://portal.digitalbulldogs.com" as const
export const DIGITAL_BULLDOGS_LIST_PATH = "/assets/getlist.php" as const
export const DIGITAL_BULLDOGS_HTTP_TIMEOUT_MS = 60_000
export const DIGITAL_BULLDOGS_MAX_BODY_BYTES = 8 * 1024 * 1024
export const DIGITAL_BULLDOGS_EXTERNAL_ID_PREFIX = "digital_bulldogs:" as const

export class DigitalBulldogsClientError extends Error {
  readonly code: "config" | "http" | "invalid_response"
  readonly status?: number
  readonly retryable: boolean

  constructor(
    code: DigitalBulldogsClientError["code"],
    message: string,
    options?: { status?: number; retryable?: boolean; cause?: unknown }
  ) {
    super(message, options?.cause ? { cause: options.cause } : undefined)
    this.name = "DigitalBulldogsClientError"
    this.code = code
    this.status = options?.status
    this.retryable = options?.retryable ?? false
  }
}

export type DigitalBulldogsFetch = (
  url: string,
  init?: RequestInit
) => Promise<Response>

export type DigitalBulldogsSeedRow = {
  email: string
  fullName: string | null
}

export type DigitalBulldogsClientDeps = {
  apiKey: string
  baseUrl?: string
  fetch?: DigitalBulldogsFetch
  timeoutMs?: number
}

export function resolveDigitalBulldogsApiKey(env: {
  DIGITAL_BULLDOGS_API_KEY?: string
}): string {
  const primary = env.DIGITAL_BULLDOGS_API_KEY?.trim() ?? ""
  if (primary) {
    return primary
  }
  const legacy = process.env.Digital_Bulldogs?.trim() ?? ""
  return legacy
}

export function buildDigitalBulldogsListUrl(input: {
  baseUrl?: string
  apiKey: string
}): string {
  const apiKey = input.apiKey.trim()
  if (!apiKey) {
    throw new DigitalBulldogsClientError(
      "config",
      "DIGITAL_BULLDOGS_API_KEY is not configured"
    )
  }
  const baseRaw = input.baseUrl?.trim() || DIGITAL_BULLDOGS_DEFAULT_BASE_URL
  let base: URL
  try {
    base = new URL(baseRaw)
  } catch (error) {
    throw new DigitalBulldogsClientError(
      "config",
      "DIGITAL_BULLDOGS_API_BASE_URL is invalid",
      { cause: error }
    )
  }
  const url = new URL(DIGITAL_BULLDOGS_LIST_PATH, base)
  url.searchParams.set("listorder", "static")
  url.searchParams.set("format", "csv")
  url.searchParams.set("key", apiKey)
  return url.toString()
}

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "")
}

export function splitFullName(fullName: string | null | undefined): {
  firstName: string | null
  lastName: string | null
} {
  const trimmed = fullName?.trim() ?? ""
  if (!trimmed) {
    return { firstName: null, lastName: null }
  }
  const parts = trimmed.split(/\s+/).filter(Boolean)
  if (parts.length === 0) {
    return { firstName: null, lastName: null }
  }
  if (parts.length === 1) {
    return { firstName: parts[0]!.slice(0, 100), lastName: null }
  }
  return {
    firstName: parts[0]!.slice(0, 100),
    lastName: parts.slice(1).join(" ").slice(0, 100),
  }
}

export function parseDigitalBulldogsSeedCsv(
  body: string
): DigitalBulldogsSeedRow[] {
  let records: unknown
  try {
    records = parse(body, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
      trim: true,
      bom: true,
    })
  } catch (error) {
    throw new DigitalBulldogsClientError(
      "invalid_response",
      "Digital Bulldogs seed list is not valid CSV",
      { cause: error }
    )
  }

  if (!Array.isArray(records)) {
    throw new DigitalBulldogsClientError(
      "invalid_response",
      "Digital Bulldogs seed list CSV parse failed"
    )
  }

  const byEmail = new Map<string, DigitalBulldogsSeedRow>()
  for (const raw of records) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      continue
    }
    const row = raw as Record<string, unknown>
    let emailRaw: string | undefined
    let fullNameRaw: string | undefined
    for (const [key, value] of Object.entries(row)) {
      const normalized = normalizeHeader(key)
      if (normalized === "email" && typeof value === "string") {
        emailRaw = value
      }
      if (
        (normalized === "fullname" || normalized === "name") &&
        typeof value === "string"
      ) {
        fullNameRaw = value
      }
    }
    if (!emailRaw) {
      continue
    }
    const normalised = normaliseEmail(emailRaw)
    const parsed = emailSchema.safeParse(normalised)
    if (!parsed.success) {
      continue
    }
    const fullName = fullNameRaw?.trim() || null
    byEmail.set(parsed.data, {
      email: parsed.data,
      fullName,
    })
  }

  return [...byEmail.values()]
}

export function createDigitalBulldogsClient(deps: DigitalBulldogsClientDeps) {
  const apiKey = deps.apiKey.trim()
  if (!apiKey) {
    throw new DigitalBulldogsClientError(
      "config",
      "DIGITAL_BULLDOGS_API_KEY is not configured"
    )
  }
  const fetchImpl = deps.fetch ?? fetch
  const timeoutMs = deps.timeoutMs ?? DIGITAL_BULLDOGS_HTTP_TIMEOUT_MS
  const listUrl = buildDigitalBulldogsListUrl({
    baseUrl: deps.baseUrl,
    apiKey,
  })

  return {
    async fetchSeedList(): Promise<DigitalBulldogsSeedRow[]> {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      let response: Response
      try {
        response = await fetchImpl(listUrl, {
          method: "GET",
          headers: { Accept: "text/csv,text/plain,*/*" },
          signal: controller.signal,
        })
      } catch (error) {
        throw new DigitalBulldogsClientError(
          "http",
          "Digital Bulldogs seed list request failed",
          { retryable: true, cause: error }
        )
      } finally {
        clearTimeout(timer)
      }

      if (!response.ok) {
        throw new DigitalBulldogsClientError(
          "http",
          `Digital Bulldogs seed list HTTP ${response.status}`,
          {
            status: response.status,
            retryable: response.status >= 500 || response.status === 429,
          }
        )
      }

      const buffer = Buffer.from(await response.arrayBuffer())
      if (buffer.byteLength > DIGITAL_BULLDOGS_MAX_BODY_BYTES) {
        throw new DigitalBulldogsClientError(
          "invalid_response",
          "Digital Bulldogs seed list exceeds size limit"
        )
      }

      const body = buffer.toString("utf8")
      if (!body.trim()) {
        throw new DigitalBulldogsClientError(
          "invalid_response",
          "Digital Bulldogs seed list is empty"
        )
      }

      const rows = parseDigitalBulldogsSeedCsv(body)
      if (rows.length === 0) {
        throw new DigitalBulldogsClientError(
          "invalid_response",
          "Digital Bulldogs seed list contained no valid emails"
        )
      }
      return rows
    },
  }
}

export type DigitalBulldogsClient = ReturnType<
  typeof createDigitalBulldogsClient
>

export const digitalBulldogsSeedRowSchema = z.object({
  email: z.string().email(),
  fullName: z.string().nullable(),
})
