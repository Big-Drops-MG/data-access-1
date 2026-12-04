import { beforeEach, describe, expect, it, vi } from "vitest"

const getSession = vi.hoisted(() => vi.fn())
const refreshOfferById = vi.hoisted(() => vi.fn())

vi.mock("@/lib/auth", () => ({ getSession }))
vi.mock("@/lib/offers/service", () => ({
  refreshOfferById,
}))

import { POST } from "./route"

function session(role: "viewer" | "operator" | "admin") {
  return {
    id: "019a0000-0000-7000-8000-000000000001",
    email: "a@example.com",
    name: "A",
    image: null,
    role,
    jobTitle: "Web Developer",
    twoFactorEnabled: true,
  }
}

const offerId = "019a0000-0000-7000-8000-0000000000aa"

describe("POST /api/offers/[id]/refresh", () => {
  beforeEach(() => {
    getSession.mockReset()
    refreshOfferById.mockReset()
  })

  it("refreshes an offer for an admin", async () => {
    getSession.mockResolvedValue(session("admin"))
    refreshOfferById.mockResolvedValue({
      id: offerId,
      everflow_offer_id: 2049,
      name: "Q4 relaunch",
      has_optizmo_mailer_access_key: true,
    })

    const response = await POST(
      new Request(`http://localhost/api/offers/${offerId}/refresh`, {
        method: "POST",
        headers: { "x-request-id": "req-1" },
      }),
      { params: Promise.resolve({ everflowOfferId: offerId }) }
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      id: offerId,
      everflow_offer_id: 2049,
    })
    expect(refreshOfferById).toHaveBeenCalledWith(offerId, {
      userId: session("admin").id,
      requestId: "req-1",
    })
  })

  it("rejects operators", async () => {
    getSession.mockResolvedValue(session("operator"))
    const response = await POST(
      new Request(`http://localhost/api/offers/${offerId}/refresh`, {
        method: "POST",
      }),
      { params: Promise.resolve({ everflowOfferId: offerId }) }
    )
    expect(response.status).toBe(403)
    expect(refreshOfferById).not.toHaveBeenCalled()
  })

  it("rejects invalid offer ids", async () => {
    getSession.mockResolvedValue(session("admin"))
    const response = await POST(
      new Request("http://localhost/api/offers/not-a-uuid/refresh", {
        method: "POST",
      }),
      { params: Promise.resolve({ everflowOfferId: "not-a-uuid" }) }
    )
    expect(response.status).toBe(422)
    expect(refreshOfferById).not.toHaveBeenCalled()
  })
})
