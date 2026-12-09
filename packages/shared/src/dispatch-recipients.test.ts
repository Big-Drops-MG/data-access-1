import { describe, expect, it } from "vitest"

import { resolveAudienceTargetCount } from "./dispatch-recipients.js"

describe("resolveAudienceTargetCount", () => {
  it("returns 0 when eligible count or value is non-positive", () => {
    expect(resolveAudienceTargetCount(0, "percent", 50)).toBe(0)
    expect(resolveAudienceTargetCount(100, "percent", 0)).toBe(0)
    expect(resolveAudienceTargetCount(0, "absolute", 10)).toBe(0)
  })

  it("caps absolute mode at eligible count", () => {
    expect(resolveAudienceTargetCount(50, "absolute", 20)).toBe(20)
    expect(resolveAudienceTargetCount(15, "absolute", 20)).toBe(15)
  })

  it("computes percent mode with ceiling and caps at 100%", () => {
    expect(resolveAudienceTargetCount(100, "percent", 100)).toBe(100)
    expect(resolveAudienceTargetCount(100, "percent", 25)).toBe(25)
    expect(resolveAudienceTargetCount(10, "percent", 1)).toBe(1)
  })
})
