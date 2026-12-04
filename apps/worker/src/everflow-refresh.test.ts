import { describe, expect, it, vi } from "vitest"

vi.mock("@workspace/shared", () => ({
  processEverflowRefreshJob: vi.fn(async () => ({
    kind: "fanout",
    enqueued: 0,
  })),
}))

import { processEverflowRefreshJob } from "@workspace/shared"

import { handleEverflowRefreshJob } from "./everflow-refresh.js"

describe("handleEverflowRefreshJob", () => {
  it("delegates to shared processEverflowRefreshJob with UnrecoverableError mapper", async () => {
    const db = {} as never
    const syncQueue = { add: vi.fn(), getJob: vi.fn() }
    const result = await handleEverflowRefreshJob(
      {},
      {
        db,
        env: {},
        syncQueue,
      }
    )
    expect(result).toEqual({ kind: "fanout", enqueued: 0 })
    expect(processEverflowRefreshJob).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        db,
        syncQueue,
        permanentFailure: expect.any(Function),
      })
    )
    const deps = vi.mocked(processEverflowRefreshJob).mock.calls[0]?.[1]
    const err = deps?.permanentFailure?.("boom")
    expect(err).toMatchObject({ name: "UnrecoverableError", message: "boom" })
  })
})
