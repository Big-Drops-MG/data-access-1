import { describe, expect, it } from "vitest"

import { OPTIZMO_SYNC_WORKER_CONCURRENCY } from "@workspace/shared"

import { syncWorkerOptions } from "./sync-worker-options.js"

describe("syncWorkerOptions", () => {
  it("caps the sync worker at Optizmo download concurrency ≤ 3", () => {
    expect(OPTIZMO_SYNC_WORKER_CONCURRENCY).toBe(3)
    expect(syncWorkerOptions()).toEqual({ concurrency: 3 })
  })
})
