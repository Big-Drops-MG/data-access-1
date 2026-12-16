import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

import { resolveRenderWorkerFile } from "./render-worker-host.js"

describe("resolveRenderWorkerFile", () => {
  it("resolves a worker script beside the host module", () => {
    const worker = resolveRenderWorkerFile()
    expect(worker.protocol).toBe("file:")
    expect(existsSync(fileURLToPath(worker))).toBe(true)
    expect(fileURLToPath(worker).replaceAll("\\", "/")).toMatch(
      /render-worker\.js$/
    )
  })
})
