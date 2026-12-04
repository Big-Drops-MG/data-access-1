import { describe, expect, it } from "vitest"

import { alertTypeLabel } from "./alerts-status"

describe("alertTypeLabel", () => {
  it("uses SD#15 labels for Everflow unsubscribe URL change", () => {
    expect(alertTypeLabel("offer_unsubscribe_url_changed")).toBe(
      "Offer unsubscribe URL changed"
    )
    expect(alertTypeLabel("everflow_offer_refresh_failed")).toBe(
      "Everflow offer refresh failed"
    )
  })

  it("falls back to spaced type names for unknown types", () => {
    expect(alertTypeLabel("custom_ops_signal")).toBe("custom ops signal")
  })
})
