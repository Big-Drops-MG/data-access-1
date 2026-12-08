import { describe, expect, it } from "vitest"

import {
  mapEverflowOfferPayload,
  normalizeOptizmoMailerAccessKey,
} from "./client"

describe("everflow client re-exports", () => {
  it("exposes mapping helpers from shared", () => {
    expect(normalizeOptizmoMailerAccessKey("plain-key")).toBe("plain-key")
    expect(
      mapEverflowOfferPayload({
        network_offer_id: 2049,
        name: "Quotifii",
        offer_status: "active",
        relationship: {},
      }).network_offer_id
    ).toBe(2049)
  })
})
