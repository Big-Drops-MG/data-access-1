import { describe, expect, it } from "vitest"

import { mockEngagementRows, mockSendingRows } from "./dashboard-mock"

describe("dashboard mock volume", () => {
  it("fills every day in the window with positive sent volume", () => {
    const rows = mockSendingRows("2026-12-01", "2026-12-07")
    expect(rows).toHaveLength(7)
    expect(rows.every((row) => row.sent > 0)).toBe(true)
    expect(rows[0]?.day).toBe("2026-12-01")
    expect(rows[6]?.day).toBe("2026-12-07")
  })

  it("is deterministic for the same range", () => {
    expect(mockSendingRows("2026-12-01", "2026-12-03")).toEqual(
      mockSendingRows("2026-12-01", "2026-12-03")
    )
    expect(mockEngagementRows("2026-12-01", "2026-12-03")).toEqual(
      mockEngagementRows("2026-12-01", "2026-12-03")
    )
  })
})
