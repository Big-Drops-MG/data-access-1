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
  buildFeedbackResponsePayload,
  feedbackFormDedupeHash,
  processArohaaFeedbackSyncJob,
} from "./arohaa-feedback-sync.js"
import type { ArohaaFeedbackClient } from "./arohaa-feedback-client.js"

const SUBMISSION = {
  submission_id: "sub_1",
  email: "ada@example.com",
  answers: { rating: "good", topics: ["a", "b"] },
  submitted_at: "2026-12-04T12:00:00.000Z",
  form_version_id: "fv_1",
  external_user_id: "ext_1",
  message_id: null,
}

function createDb(insertResults: Array<{ id: string } | undefined> = []) {
  let insertIndex = 0
  const selectResults: unknown[][] = [[]]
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
    const db = createDb([{ id: "fb_1" }])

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
    const db = createDb([undefined])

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
})
