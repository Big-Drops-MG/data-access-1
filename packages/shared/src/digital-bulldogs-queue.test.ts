import { describe, expect, it, vi } from "vitest"

import {
  DIGITAL_BULLDOGS_SEED_SYNC_INTERVAL_MS,
  DIGITAL_BULLDOGS_SEED_SYNC_JOB_NAME,
  DIGITAL_BULLDOGS_SEED_SYNC_JOB_OPTIONS,
  digitalBulldogsSeedSyncJobId,
  enqueueDigitalBulldogsSeedSync,
} from "./digital-bulldogs-queue.js"

describe("digital bulldogs seed sync queue", () => {
  it("uses 24h interval constant", () => {
    expect(DIGITAL_BULLDOGS_SEED_SYNC_INTERVAL_MS).toBe(86_400_000)
  })

  it("uses distinct job ids for manual triggers", () => {
    const scheduled = digitalBulldogsSeedSyncJobId(
      "scheduled",
      new Date("2026-12-08T12:00:00Z")
    )
    const manual = digitalBulldogsSeedSyncJobId(
      "manual",
      new Date("2026-12-08T12:00:00Z")
    )
    expect(scheduled).toContain("digital-bulldogs-seed-sync-")
    expect(manual).toContain("manual-")
    expect(manual).not.toBe(scheduled)
  })

  it("enqueues with standard retry options", async () => {
    const add = vi.fn().mockResolvedValue(undefined)
    await enqueueDigitalBulldogsSeedSync(
      { add, getJob: vi.fn() },
      { trigger: "manual", requestId: "req_1" }
    )
    expect(add).toHaveBeenCalledWith(
      DIGITAL_BULLDOGS_SEED_SYNC_JOB_NAME,
      { trigger: "manual", request_id: "req_1" },
      expect.objectContaining({
        attempts: DIGITAL_BULLDOGS_SEED_SYNC_JOB_OPTIONS.attempts,
        jobId: expect.stringContaining("manual-"),
      })
    )
  })
})
