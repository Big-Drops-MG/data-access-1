import { beforeEach, describe, expect, it, vi } from "vitest"

const captureException = vi.fn()
const setFingerprint = vi.fn()
const setTag = vi.fn()

vi.mock("@sentry/node", () => ({
  init: vi.fn(),
  flush: vi.fn(async () => true),
  captureException,
  withScope: (
    callback: (scope: {
      setTag: typeof setTag
      setFingerprint: typeof setFingerprint
    }) => void
  ) => {
    callback({ setTag, setFingerprint })
  },
}))

vi.mock("@workspace/shared", () => ({
  resolveSentryEnvironment: () => "test",
  resolveSentryRelease: () => "test-release",
  sanitizeSentryEvent: <T>(event: T) => event,
  shouldIgnoreSentryError: (error: unknown) => {
    if (
      error instanceof Error &&
      "code" in error &&
      (error as { code?: string }).code === "ECONNRESET"
    ) {
      return true
    }
    return false
  },
  workerErrorFingerprint: (queue: string, jobName: string, error: unknown) => [
    queue,
    jobName,
    error instanceof Error ? error.name : typeof error,
  ],
}))

describe("worker sentry capture", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  it("fingerprints by queue, job name, and error type with readable stack", async () => {
    const { captureWorkerException } = await import("./sentry.js")
    const error = new TypeError("sentry-readable-stack")
    captureWorkerException(error, {
      queue: "send-email",
      jobName: "send-email",
      jobId: "job_1",
      requestId: "req_1",
    })

    expect(setFingerprint).toHaveBeenCalledWith([
      "send-email",
      "send-email",
      "TypeError",
    ])
    expect(captureException).toHaveBeenCalledWith(error)
    expect(error.stack).toContain("sentry-readable-stack")
  })

  it("ignores ECONNRESET", async () => {
    const { captureWorkerException } = await import("./sentry.js")
    const error = new Error("socket hang up") as Error & { code: string }
    error.code = "ECONNRESET"
    captureWorkerException(error, {
      queue: "send-email",
      jobName: "send-email",
    })
    expect(captureException).not.toHaveBeenCalled()
  })
})
