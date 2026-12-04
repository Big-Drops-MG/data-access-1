import { describe, expect, it, vi } from "vitest"

import {
  AROHAA_FEEDBACK_SYNC_JOB_NAME,
  AROHAA_FEEDBACK_SYNC_JOB_OPTIONS,
  arohaaFeedbackSyncJobId,
  createEnqueueArohaaFeedbackSync,
  enqueueArohaaFeedbackSync,
} from "./arohaa-feedback-queue.js"

describe("arohaa-feedback-queue", () => {
  it("builds a day-scoped job id", () => {
    expect(arohaaFeedbackSyncJobId("2026-12-04")).toBe(
      "arohaa-feedback-2026-12-04"
    )
    expect(AROHAA_FEEDBACK_SYNC_JOB_OPTIONS.attempts).toBe(3)
  })

  it("enqueues arohaa-feedback-sync with options", async () => {
    const add = vi.fn(async () => undefined)
    await enqueueArohaaFeedbackSync(
      { add, getJob: vi.fn() },
      {
        trigger: "manual",
        requestId: "req_1",
        now: new Date("2026-12-04T15:00:00.000Z"),
      }
    )

    expect(add).toHaveBeenCalledWith(
      AROHAA_FEEDBACK_SYNC_JOB_NAME,
      {
        trigger: "manual",
        request_id: "req_1",
        since: undefined,
      },
      expect.objectContaining({
        jobId: "arohaa-feedback-2026-12-04",
        attempts: 3,
      })
    )
  })

  it("defaults trigger to scheduled", async () => {
    const add = vi.fn(async () => undefined)
    await enqueueArohaaFeedbackSync(
      { add, getJob: vi.fn() },
      { now: new Date("2026-12-04T15:00:00.000Z") }
    )
    expect(add.mock.calls[0]![1]).toMatchObject({ trigger: "scheduled" })
  })

  it("ignores duplicate in-flight job ids", async () => {
    const add = vi.fn(async () => {
      throw new Error("Job arohaa-feedback-2026-12-04 already exists")
    })
    await expect(
      enqueueArohaaFeedbackSync(
        { add, getJob: vi.fn() },
        { now: new Date("2026-12-04T15:00:00.000Z") }
      )
    ).resolves.toBeUndefined()
  })

  it("rethrows non-duplicate enqueue failures", async () => {
    const add = vi.fn(async () => {
      throw new Error("redis down")
    })
    await expect(
      enqueueArohaaFeedbackSync(
        { add, getJob: vi.fn() },
        { now: new Date("2026-12-04T15:00:00.000Z") }
      )
    ).rejects.toThrow("redis down")
  })

  it("createEnqueueArohaaFeedbackSync binds the queue", async () => {
    const add = vi.fn(async () => undefined)
    const enqueue = createEnqueueArohaaFeedbackSync({ add, getJob: vi.fn() })
    await enqueue({
      trigger: "manual",
      now: new Date("2026-12-04T15:00:00.000Z"),
    })
    expect(add).toHaveBeenCalledOnce()
  })

  it("uses the current date when now is omitted", async () => {
    const add = vi.fn(async () => undefined)
    await enqueueArohaaFeedbackSync({ add, getJob: vi.fn() })
    expect(add).toHaveBeenCalledOnce()
    expect(add.mock.calls[0]![2]).toEqual(
      expect.objectContaining({
        jobId: expect.stringMatching(/^arohaa-feedback-\d{4}-\d{2}-\d{2}$/),
      })
    )
  })
})
