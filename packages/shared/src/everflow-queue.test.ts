import { describe, expect, it, vi } from "vitest"

import {
  EVERFLOW_REFRESH_JOB_NAME,
  EVERFLOW_REFRESH_JOB_OPTIONS,
  EVERFLOW_REFRESH_WORKER_CONCURRENCY,
  createEnqueueEverflowRefresh,
  enqueueEverflowRefreshJob,
  everflowRefreshJobId,
} from "./everflow-queue.js"

const OFFER_ID = "019a0000-0000-7000-8000-0000000000aa"
const REQUEST_ID = "019a0000-0000-7000-8000-0000000000ff"

describe("everflow-queue", () => {
  it("builds daily job ids", () => {
    expect(everflowRefreshJobId(OFFER_ID, "2026-12-04")).toBe(
      `everflow-${OFFER_ID}-2026-12-04`
    )
    expect(EVERFLOW_REFRESH_WORKER_CONCURRENCY).toBe(3)
    expect(EVERFLOW_REFRESH_JOB_OPTIONS.attempts).toBe(3)
  })

  it("enqueues one job per offer with retry backoff", async () => {
    const add = vi.fn(async () => undefined)
    await enqueueEverflowRefreshJob(
      { add, getJob: vi.fn() },
      {
        offerId: OFFER_ID,
        trigger: "manual",
        requestId: REQUEST_ID,
        now: new Date("2026-12-04T08:00:00.000Z"),
      }
    )
    expect(add).toHaveBeenCalledWith(
      EVERFLOW_REFRESH_JOB_NAME,
      expect.objectContaining({
        offer_id: OFFER_ID,
        trigger: "manual",
        request_id: REQUEST_ID,
      }),
      expect.objectContaining({
        jobId: `everflow-${OFFER_ID}-2026-12-04`,
        attempts: 3,
        backoff: { type: "exponential", delay: 60_000 },
      })
    )
  })

  it("ignores duplicate in-flight job ids", async () => {
    const add = vi.fn(async () => {
      throw new Error("Job everflow:... already exists")
    })
    await expect(
      enqueueEverflowRefreshJob(
        { add, getJob: vi.fn() },
        { offerId: OFFER_ID, now: new Date("2026-12-04T08:00:00.000Z") }
      )
    ).resolves.toBeUndefined()
  })

  it("binds createEnqueueEverflowRefresh to a queue", async () => {
    const add = vi.fn(async () => undefined)
    const enqueue = createEnqueueEverflowRefresh({ add, getJob: vi.fn() })
    await enqueue({
      offerId: OFFER_ID,
      trigger: "scheduled",
      now: new Date("2026-12-04T08:00:00.000Z"),
    })
    expect(add).toHaveBeenCalledWith(
      EVERFLOW_REFRESH_JOB_NAME,
      expect.objectContaining({ trigger: "scheduled" }),
      expect.objectContaining({ jobId: `everflow-${OFFER_ID}-2026-12-04` })
    )
  })
})
