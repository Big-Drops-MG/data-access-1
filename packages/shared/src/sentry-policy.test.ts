import { describe, expect, it } from "vitest"

import { AppError } from "./errors.js"
import {
  resolveSentryEnvironment,
  resolveSentryRelease,
  sanitizeSentryEvent,
  shouldIgnoreSentryError,
  workerErrorFingerprint,
} from "./sentry-policy.js"

describe("sentry-policy (SD#15.8)", () => {
  it("resolves release from SENTRY_RELEASE then GITHUB_SHA", () => {
    expect(resolveSentryRelease({ SENTRY_RELEASE: "abc123" })).toBe("abc123")
    expect(resolveSentryRelease({ GITHUB_SHA: "def456" })).toBe("def456")
    expect(resolveSentryRelease({})).toBeUndefined()
  })

  it("resolves environment from EMAILHUB_ENV", () => {
    expect(resolveSentryEnvironment({ EMAILHUB_ENV: "prod" })).toBe("prod")
    expect(resolveSentryEnvironment({ EMAILHUB_ENV: "dev" })).toBe("dev")
    expect(resolveSentryEnvironment({ NODE_ENV: "production" })).toBe("prod")
  })

  it("ignores expected AppError statuses and ECONNRESET", () => {
    expect(shouldIgnoreSentryError(AppError.notFound())).toBe(true)
    expect(shouldIgnoreSentryError(AppError.unauthorized())).toBe(true)
    expect(shouldIgnoreSentryError(AppError.internal())).toBe(false)
    expect(shouldIgnoreSentryError(AppError.unavailable())).toBe(false)

    const reset = new Error("socket hang up") as Error & { code: string }
    reset.code = "ECONNRESET"
    expect(shouldIgnoreSentryError(reset)).toBe(true)
  })

  it("builds worker fingerprints from queue, job, and error type", () => {
    expect(
      workerErrorFingerprint("send-email", "send-email", new TypeError("x"))
    ).toEqual(["send-email", "send-email", "TypeError"])
  })

  it("strips request bodies, cookies, and sensitive extras", () => {
    const sanitized = sanitizeSentryEvent({
      request: {
        url: "https://example.com",
        cookies: { session: "secret" },
        data: { email: "a@b.com" },
        headers: { authorization: "Bearer x" },
      },
      user: { id: "u1", email: "a@b.com", ip_address: "1.2.3.4" },
      extra: {
        request_id: "r1",
        merge_data: { x: 1 },
        password: "nope",
      },
    })

    expect(sanitized?.request).toEqual({ url: "https://example.com" })
    expect(sanitized?.user).toEqual({ id: "u1" })
    expect(sanitized?.extra).toEqual({ request_id: "r1" })
  })

  it("keeps readable stacks on thrown errors that should be reported", () => {
    const error = new Error("sentry-readable-stack")
    expect(shouldIgnoreSentryError(error)).toBe(false)
    expect(error.stack).toContain("sentry-readable-stack")
  })
})
