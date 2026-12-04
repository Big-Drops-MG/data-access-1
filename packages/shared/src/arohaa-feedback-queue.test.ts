import { describe, expect, it, vi } from "vitest"

import {
  AROHAA_FEEDBACK_SYNC_JOB_NAME,
  AROHAA_FEEDBACK_SYNC_JOB_OPTIONS,
  arohaaFeedbackSyncJobId,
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
})
