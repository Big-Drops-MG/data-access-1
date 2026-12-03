import { beforeEach, describe, expect, it, vi } from "vitest"

const captureException = vi.fn()
const withScope = vi.fn(
  (callback: (scope: { setTag: ReturnType<typeof vi.fn> }) => void) => {
    callback({ setTag: vi.fn() })
  }
)

vi.mock("@sentry/nextjs", () => ({
  captureException,
  withScope,
  flush: vi.fn(async () => true),
}))

vi.mock("@workspace/logger", () => ({
  getRequestId: () => "req_test",
}))

describe("captureWebException", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  it("captures thrown errors with a readable stack", async () => {
    const { captureWebException } = await import("./sentry")
    const error = new Error("sentry-readable-stack")
    captureWebException(error, { path: "/api/test", method: "GET" })
    expect(captureException).toHaveBeenCalledWith(error)
    expect(error.stack).toContain("sentry-readable-stack")
  })

  it("skips expected client AppErrors", async () => {
    const { AppError } = await import("@workspace/shared")
    const { captureWebException } = await import("./sentry")
    captureWebException(AppError.notFound())
    expect(captureException).not.toHaveBeenCalled()
  })
})
