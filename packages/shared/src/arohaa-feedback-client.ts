import { z } from "zod"

export const AROHAA_FEEDBACK_DEFAULT_PATH = "/v1/feedback-submissions"
export const AROHAA_FEEDBACK_HTTP_TIMEOUT_MS = 10_000
export const AROHAA_FEEDBACK_PAGE_LIMIT = 100

export class ArohaaFeedbackClientError extends Error {
  readonly code: "config" | "http" | "invalid_response"
  readonly status?: number
  readonly retryable: boolean

  constructor(
    code: ArohaaFeedbackClientError["code"],
    message: string,
    options?: { status?: number; retryable?: boolean; cause?: unknown }
  ) {
    super(message, options?.cause ? { cause: options.cause } : undefined)
    this.name = "ArohaaFeedbackClientError"
    this.code = code
    this.status = options?.status
    this.retryable = options?.retryable ?? false
  }
}

export type ArohaaFetch = (url: string, init?: RequestInit) => Promise<Response>

const answerValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.null(),
])

export const arohaaFeedbackAnswerEntrySchema = z.object({
  key: z.string().min(1).optional(),
  label: z.string().min(1).optional(),
  value: answerValueSchema,
})

export const arohaaFeedbackSubmissionSchema = z
  .object({
    submission_id: z.string().trim().min(1).max(256),
    email: z.string().trim().email().optional().nullable(),
    external_user_id: z.string().trim().min(1).max(256).optional().nullable(),
    message_id: z.string().uuid().optional().nullable(),
    form_version_id: z.string().trim().min(1).max(256).optional().nullable(),
    answers: z.union([
      z.record(z.string(), answerValueSchema),
      z.array(arohaaFeedbackAnswerEntrySchema),
    ]),
    submitted_at: z.string().datetime({ offset: true }),
  })
  .refine(
    (row) =>
      (row.email != null && row.email.trim() !== "") ||
      (row.external_user_id != null && row.external_user_id.trim() !== ""),
    { message: "email or external_user_id is required" }
  )

export const arohaaFeedbackListEnvelopeSchema = z.object({
  items: z.array(z.unknown()),
  next_cursor: z.string().trim().min(1).max(512).optional().nullable(),
})

export const arohaaFeedbackListResponseSchema = z.object({
  items: z.array(arohaaFeedbackSubmissionSchema),
  next_cursor: z.string().trim().min(1).max(512).optional().nullable(),
})

export type ArohaaFeedbackSubmission = z.infer<
  typeof arohaaFeedbackSubmissionSchema
>
export type ArohaaFeedbackListResponse = z.infer<
  typeof arohaaFeedbackListResponseSchema
>

function normalizeSubmissionCandidate(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return raw
  }
  const row = { ...(raw as Record<string, unknown>) }
  if (typeof row.email === "string") {
    const trimmed = row.email.trim()
    if (!trimmed) {
      row.email = null
    } else {
      const emailCheck = z.string().email().safeParse(trimmed)
      row.email = emailCheck.success ? emailCheck.data : null
    }
  }
  if (typeof row.form_version_id === "string" && !row.form_version_id.trim()) {
    row.form_version_id = null
  }
  if (
    typeof row.external_user_id === "string" &&
    !row.external_user_id.trim()
  ) {
    row.external_user_id = null
  }
  if (typeof row.message_id === "string" && !row.message_id.trim()) {
    row.message_id = null
  }
  return row
}

export function parseArohaaFeedbackListResponse(body: unknown): {
  items: ArohaaFeedbackSubmission[]
  next_cursor: string | null | undefined
  skippedInvalid: number
} {
  const envelope = arohaaFeedbackListEnvelopeSchema.safeParse(body)
  if (!envelope.success) {
    throw new ArohaaFeedbackClientError(
      "invalid_response",
      "Arohaa feedback submissions response failed schema validation",
      { retryable: false }
    )
  }

  const items: ArohaaFeedbackSubmission[] = []
  let skippedInvalid = 0
  for (const candidate of envelope.data.items) {
    const parsed = arohaaFeedbackSubmissionSchema.safeParse(
      normalizeSubmissionCandidate(candidate)
    )
    if (!parsed.success) {
      skippedInvalid += 1
      continue
    }
    items.push(parsed.data)
  }

  return {
    items,
    next_cursor: envelope.data.next_cursor,
    skippedInvalid,
  }
}

export type ArohaaFeedbackClientDeps = {
  apiKey: string
  baseUrl: string
  path?: string
  fetchImpl?: ArohaaFetch
  timeoutMs?: number
}

export type ListArohaaFeedbackSubmissionsInput = {
  since?: Date | null
  cursor?: string | null
  limit?: number
}

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim()
  if (!trimmed) {
    throw new ArohaaFeedbackClientError(
      "config",
      "AROHAA_API_BASE_URL is not configured"
    )
  }
  return trimmed.replace(/\/+$/, "")
}

function normalizePath(path: string | undefined): string {
  const raw = (path ?? AROHAA_FEEDBACK_DEFAULT_PATH).trim()
  if (!raw) {
    return AROHAA_FEEDBACK_DEFAULT_PATH
  }
  return raw.startsWith("/") ? raw : `/${raw}`
}

export function createArohaaFeedbackClient(deps: ArohaaFeedbackClientDeps) {
  const apiKey = deps.apiKey.trim()
  if (!apiKey) {
    throw new ArohaaFeedbackClientError(
      "config",
      "AROHAA_API_KEY is not configured"
    )
  }

  const baseUrl = normalizeBaseUrl(deps.baseUrl)
  const path = normalizePath(deps.path)
  const fetchImpl = deps.fetchImpl ?? fetch
  const timeoutMs = deps.timeoutMs ?? AROHAA_FEEDBACK_HTTP_TIMEOUT_MS

  async function listSubmissions(
    input: ListArohaaFeedbackSubmissionsInput = {}
  ): Promise<ArohaaFeedbackListResponse> {
    const url = new URL(`${baseUrl}${path}`)
    const limit = Math.min(
      Math.max(input.limit ?? AROHAA_FEEDBACK_PAGE_LIMIT, 1),
      500
    )
    url.searchParams.set("limit", String(limit))
    if (input.since) {
      url.searchParams.set("since", input.since.toISOString())
    }
    if (input.cursor?.trim()) {
      url.searchParams.set("cursor", input.cursor.trim())
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let response: Response
    try {
      response = await fetchImpl(url.toString(), {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        signal: controller.signal,
      })
    } catch (error) {
      throw new ArohaaFeedbackClientError(
        "http",
        "Arohaa feedback submissions request failed",
        { retryable: true, cause: error }
      )
    } finally {
      clearTimeout(timer)
    }

    if (!response.ok) {
      throw new ArohaaFeedbackClientError(
        "http",
        `Arohaa feedback submissions returned ${response.status}`,
        {
          status: response.status,
          retryable: response.status >= 500 || response.status === 429,
        }
      )
    }

    let body: unknown
    try {
      body = await response.json()
    } catch (error) {
      throw new ArohaaFeedbackClientError(
        "invalid_response",
        "Arohaa feedback submissions returned invalid JSON",
        { retryable: false, cause: error }
      )
    }

    const parsed = parseArohaaFeedbackListResponse(body)
    return {
      items: parsed.items,
      next_cursor: parsed.next_cursor ?? null,
    }
  }

  return { listSubmissions }
}

export type ArohaaFeedbackClient = ReturnType<typeof createArohaaFeedbackClient>
