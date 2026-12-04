import { beforeEach, describe, expect, it, vi } from "vitest"

const recordIntegrationResult = vi.hoisted(() => vi.fn())
const findOrCreateRecipient = vi.hoisted(() => vi.fn())

vi.mock("./integration-sync-state.js", () => ({
  recordIntegrationResult,
}))

vi.mock("./trigger-email.js", () => ({
  findOrCreateRecipient,
}))

import {
  ArohaaFeedbackClientError,
  type ArohaaFeedbackClient,
} from "./arohaa-feedback-client.js"
import {
  buildFeedbackResponsePayload,
  feedbackFormDedupeHash,
  insertFeedbackFormSubmission,
  processArohaaFeedbackSyncJob,
} from "./arohaa-feedback-sync.js"

const SUBMISSION = {
  submission_id: "sub_1",
  email: "ada@example.com",
  answers: { rating: "good", topics: ["a", "b"] },
  submitted_at: "2026-12-04T12:00:00.000Z",
  form_version_id: "fv_1",
  external_user_id: "ext_1",
  message_id: null,
}

function createDb(options?: {
  insertResults?: Array<{ id: string } | undefined>
  selectResults?: unknown[][]
}) {
  let insertIndex = 0
  const insertResults = options?.insertResults ?? []
  const selectResults = options?.selectResults ?? [[]]
  let selectIndex = 0

  return {
    select: vi.fn(() => {
      const result = selectResults[selectIndex] ?? []
      selectIndex += 1
      const chain = {
        from: vi.fn(),
        where: vi.fn(),
        limit: vi.fn(async () => result),
        then: (
          onFulfilled?: (value: unknown) => unknown,
          onRejected?: (reason: unknown) => unknown
        ) => Promise.resolve(result).then(onFulfilled, onRejected),
      }
      chain.from.mockReturnValue(chain)
      chain.where.mockReturnValue(chain)
      return chain
    }),
    insert: vi.fn(() => {
      const row = insertResults[insertIndex]
      insertIndex += 1
      const returning = vi.fn(async () => (row ? [row] : []))
      const onConflictDoNothing = vi.fn(() => ({ returning }))
      const values = vi.fn(() => ({ onConflictDoNothing }))
      return { values }
    }),
  }
}

describe("feedbackFormDedupeHash", () => {
  it("is stable for the same Arohaa submission id", () => {
    expect(feedbackFormDedupeHash("sub_1")).toBe(
      feedbackFormDedupeHash("sub_1")
    )
    expect(feedbackFormDedupeHash("sub_1")).not.toBe(
      feedbackFormDedupeHash("sub_2")
    )
  })
})

describe("buildFeedbackResponsePayload", () => {
  it("snapshots answers and form metadata", () => {
    expect(buildFeedbackResponsePayload(SUBMISSION)).toEqual({
      answers: SUBMISSION.answers,
      form_version_id: "fv_1",
      submitted_at: SUBMISSION.submitted_at,
      external_user_id: "ext_1",
      message_id: null,
    })
  })
})

describe("insertFeedbackFormSubmission", () => {
  beforeEach(() => {
    findOrCreateRecipient.mockReset()
    findOrCreateRecipient.mockResolvedValue({
      id: "01900000-0000-7000-8000-000000000001",
    })
  })

  it("resolves recipients by external user id when email is absent", async () => {
    const db = createDb({
      insertResults: [{ id: "fb_ext" }],
      selectResults: [[{ id: "01900000-0000-7000-8000-000000000099" }]],
    })

    const result = await insertFeedbackFormSubmission(db as never, {
      submission_id: "sub_ext",
      email: null,
      external_user_id: "ext_only",
      answers: [{ key: "q1", label: "Q1", value: "yes" }],
      submitted_at: "2026-12-04T12:00:00.000Z",
      form_version_id: null,
      message_id: "019a0000-0000-7000-8000-0000000000aa",
    })

    expect(result).toBe("inserted")
    expect(findOrCreateRecipient).not.toHaveBeenCalled()
    expect(db.insert).toHaveBeenCalled()
  })

  it("inserts without recipient when external user id is unknown", async () => {
    const db = createDb({
      insertResults: [{ id: "fb_unknown_ext" }],
      selectResults: [[]],
    })

    const result = await insertFeedbackFormSubmission(db as never, {
      submission_id: "sub_unknown_ext",
      email: null,
      external_user_id: "missing_ext",
      answers: { rating: "ok" },
      submitted_at: "2026-12-04T12:00:00.000Z",
    })

    expect(result).toBe("inserted")
    const values = (db.insert as ReturnType<typeof vi.fn>).mock.results[0]
      ?.value.values as ReturnType<typeof vi.fn>
    expect(values.mock.calls[0]![0].recipientId).toBeNull()
  })

  it("allows insert without a recipient when identifiers are missing", async () => {
    const db = createDb({ insertResults: [{ id: "fb_orphan" }] })
    const result = await insertFeedbackFormSubmission(db as never, {
      submission_id: "sub_orphan",
      email: "  ",
      external_user_id: "  ",
      answers: { rating: 5 },
      submitted_at: "2026-12-04T12:00:00.000Z",
    })
    expect(result).toBe("inserted")
    expect(
      buildFeedbackResponsePayload({
        submission_id: "sub_orphan",
        answers: { rating: 5 },
        submitted_at: "2026-12-04T12:00:00.000Z",
      })
    ).toMatchObject({
      form_version_id: null,
      external_user_id: null,
      message_id: null,
    })
  })
})

describe("processArohaaFeedbackSyncJob", () => {
  beforeEach(() => {
    recordIntegrationResult.mockReset()
    recordIntegrationResult.mockResolvedValue({})
    findOrCreateRecipient.mockReset()
    findOrCreateRecipient.mockResolvedValue({
      id: "01900000-0000-7000-8000-000000000001",
    })
  })

  it("skips when Arohaa credentials are missing", async () => {
    const result = await processArohaaFeedbackSyncJob(
      { trigger: "scheduled" },
      {
        db: createDb() as never,
        env: {},
      }
    )

    expect(result.kind).toBe("skipped_unconfigured")
    expect(recordIntegrationResult).not.toHaveBeenCalled()
  })

  it("inserts new submissions and records integration success", async () => {
    const client: ArohaaFeedbackClient = {
      listSubmissions: vi.fn(async () => ({
        items: [SUBMISSION],
        next_cursor: null,
      })),
    }
    const db = createDb({ insertResults: [{ id: "fb_1" }] })

    const result = await processArohaaFeedbackSyncJob(
      { trigger: "manual" },
      {
        db: db as never,
        env: {
          AROHAA_API_KEY: "secret",
          AROHAA_API_BASE_URL: "https://arohaa.example",
        },
        client,
      }
    )

    expect(result).toEqual({
      kind: "synced",
      fetched: 1,
      inserted: 1,
      skippedDuplicate: 0,
      skippedInvalid: 0,
    })
    expect(findOrCreateRecipient).toHaveBeenCalledWith(db, "ada@example.com", {
      externalUserId: "ext_1",
    })
    expect(recordIntegrationResult).toHaveBeenCalledWith(db, {
      name: "arohaa_feedback",
      ok: true,
    })
  })

  it("counts duplicates when onConflict returns no row", async () => {
    const client: ArohaaFeedbackClient = {
      listSubmissions: vi.fn(async () => ({
        items: [SUBMISSION],
        next_cursor: null,
      })),
    }
    const db = createDb({ insertResults: [undefined] })

    const result = await processArohaaFeedbackSyncJob(
      { trigger: "scheduled" },
      {
        db: db as never,
        env: {
          AROHAA_API_KEY: "secret",
          AROHAA_API_BASE_URL: "https://arohaa.example",
        },
        client,
      }
    )

    expect(result.skippedDuplicate).toBe(1)
    expect(result.inserted).toBe(0)
  })

  it("paginates with since cursor and counts invalid items", async () => {
    const listSubmissions = vi
      .fn()
      .mockResolvedValueOnce({
        items: [
          SUBMISSION,
          {
            submission_id: "sub_bad",
            email: "bad@example.com",
            answers: { rating: "bad" },
            submitted_at: "2026-12-04T12:00:00.000Z",
          },
        ],
        next_cursor: " page-2 ",
      })
      .mockResolvedValueOnce({
        items: [],
        next_cursor: "page-3",
      })

    const client: ArohaaFeedbackClient = { listSubmissions }
    const db = createDb({
      insertResults: [{ id: "fb_1" }],
      selectResults: [
        [{ lastSuccessAt: new Date("2026-12-01T00:00:00.000Z") }],
      ],
    })
    db.insert.mockImplementationOnce(() => {
      const returning = vi.fn(async () => [{ id: "fb_1" }])
      const onConflictDoNothing = vi.fn(() => ({ returning }))
      const values = vi.fn(() => ({ onConflictDoNothing }))
      return { values }
    })
    db.insert.mockImplementationOnce(() => {
      throw new Error("constraint failed")
    })

    const result = await processArohaaFeedbackSyncJob(
      {
        trigger: "scheduled",
        since: "2026-11-30T00:00:00.000Z",
      },
      {
        db: db as never,
        env: {
          AROHAA_API_KEY: "secret",
          AROHAA_API_BASE_URL: "https://arohaa.example",
        },
        client,
      }
    )

    expect(listSubmissions).toHaveBeenCalledTimes(2)
    expect(listSubmissions.mock.calls[0]![0]).toMatchObject({
      since: new Date("2026-11-30T00:00:00.000Z"),
      cursor: null,
    })
    expect(listSubmissions.mock.calls[1]![0]).toMatchObject({
      cursor: "page-2",
    })
    expect(result).toEqual({
      kind: "synced",
      fetched: 2,
      inserted: 1,
      skippedDuplicate: 0,
      skippedInvalid: 1,
    })
  })

  it("falls back to lastSuccessAt when since is invalid", async () => {
    const lastSuccessAt = new Date("2026-12-02T00:00:00.000Z")
    const listSubmissions = vi.fn(async () => ({
      items: [],
      next_cursor: null,
    }))
    const db = createDb({
      selectResults: [[{ lastSuccessAt }]],
    })

    await processArohaaFeedbackSyncJob(
      { since: "not-a-date" },
      {
        db: db as never,
        env: {
          AROHAA_API_KEY: "secret",
          AROHAA_API_BASE_URL: "https://arohaa.example",
        },
        client: { listSubmissions },
      }
    )

    expect(listSubmissions.mock.calls[0]![0].since).toEqual(lastSuccessAt)
  })

  it("records failure and returns skipped_unconfigured for config client errors", async () => {
    const client: ArohaaFeedbackClient = {
      listSubmissions: vi.fn(async () => {
        throw new ArohaaFeedbackClientError("config", "bad config")
      }),
    }
    const db = createDb()

    const result = await processArohaaFeedbackSyncJob(
      { trigger: "manual" },
      {
        db: db as never,
        env: {
          AROHAA_API_KEY: "secret",
          AROHAA_API_BASE_URL: "https://arohaa.example",
        },
        client,
      }
    )

    expect(result.kind).toBe("skipped_unconfigured")
    expect(recordIntegrationResult).toHaveBeenCalledWith(db, {
      name: "arohaa_feedback",
      ok: false,
      error: "bad config",
    })
  })

  it("skips invalid items without email masking and uses fallback error text", async () => {
    const blank = new Error("   ")
    const client: ArohaaFeedbackClient = {
      listSubmissions: vi.fn(async () => ({
        items: [
          {
            submission_id: "sub_no_email",
            email: null,
            external_user_id: "ext_2",
            answers: { rating: "ok" },
            submitted_at: "2026-12-04T12:00:00.000Z",
          },
        ],
        next_cursor: null,
      })),
    }
    const db = createDb({
      insertResults: [],
      selectResults: [[], []],
    })
    db.insert.mockImplementation(() => {
      throw blank
    })

    const result = await processArohaaFeedbackSyncJob(
      { trigger: "manual" },
      {
        db: db as never,
        env: {
          AROHAA_API_KEY: "secret",
          AROHAA_API_BASE_URL: "https://arohaa.example",
        },
        client,
      }
    )

    expect(result.skippedInvalid).toBe(1)
    expect(result.inserted).toBe(0)
  })

  it("inserts email-less submissions without masking", async () => {
    const client: ArohaaFeedbackClient = {
      listSubmissions: vi.fn(async () => ({
        items: [
          {
            submission_id: "sub_ext_only",
            email: null,
            external_user_id: "ext_known",
            answers: { rating: "ok" },
            submitted_at: "2026-12-04T12:00:00.000Z",
          },
        ],
        next_cursor: null,
      })),
    }
    const db = createDb({
      insertResults: [{ id: "fb_ext_only" }],
      selectResults: [[], [{ id: "01900000-0000-7000-8000-000000000099" }]],
    })

    const result = await processArohaaFeedbackSyncJob(
      { trigger: "manual" },
      {
        db: db as never,
        env: {
          AROHAA_API_KEY: "secret",
          AROHAA_API_BASE_URL: "https://arohaa.example",
        },
        client,
      }
    )

    expect(result.inserted).toBe(1)
    expect(findOrCreateRecipient).not.toHaveBeenCalled()
  })

  it("rethrows non-config failures after recording integration error", async () => {
    const client: ArohaaFeedbackClient = {
      listSubmissions: vi.fn(async () => {
        throw new ArohaaFeedbackClientError("http", "upstream down", {
          status: 503,
          retryable: true,
        })
      }),
    }
    const db = createDb()

    await expect(
      processArohaaFeedbackSyncJob(
        { trigger: "scheduled" },
        {
          db: db as never,
          env: {
            AROHAA_API_KEY: "secret",
            AROHAA_API_BASE_URL: "https://arohaa.example",
          },
          client,
        }
      )
    ).rejects.toMatchObject({ code: "http" })

    expect(recordIntegrationResult).toHaveBeenCalledWith(db, {
      name: "arohaa_feedback",
      ok: false,
      error: "upstream down",
    })
  })

  it("uses a created client when none is injected", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ items: [], next_cursor: null })
    )
    const originalFetch = globalThis.fetch
    globalThis.fetch = fetchImpl as typeof fetch

    try {
      const result = await processArohaaFeedbackSyncJob(
        { trigger: "scheduled" },
        {
          db: createDb() as never,
          env: {
            AROHAA_API_KEY: "secret",
            AROHAA_API_BASE_URL: "https://arohaa.example",
            AROHAA_FEEDBACK_SUBMISSIONS_PATH: "/v1/custom",
          },
        }
      )
      expect(result.kind).toBe("synced")
      expect(fetchImpl).toHaveBeenCalled()
      expect(String(fetchImpl.mock.calls[0]![0])).toContain("/v1/custom")
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
