import { beforeEach, describe, expect, it, vi } from "vitest"

const getSession = vi.hoisted(() => vi.fn())
const listTemplateTestRecipients = vi.hoisted(() => vi.fn())

vi.mock("@/lib/auth", () => ({ getSession }))
vi.mock("@/lib/templates/template-test-recipients", () => ({
  listTemplateTestRecipients,
}))

import { GET } from "./route"

function session(role: "viewer" | "operator") {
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

const offerId = "019a0000-0000-7000-8000-0000000000dd"

describe("GET /api/templates/test-recipients", () => {
  beforeEach(() => {
    getSession.mockReset()
    listTemplateTestRecipients.mockReset()
  })

  it("rejects a viewer", async () => {
    getSession.mockResolvedValue(session("viewer"))
    const response = await GET(
      new Request(
        `http://localhost/api/templates/test-recipients?email_type=thank_you&offer_id=${offerId}`
      )
    )
    expect(response.status).toBe(403)
    expect(listTemplateTestRecipients).not.toHaveBeenCalled()
  })

  it("lists saved addresses for the offer and email type", async () => {
    getSession.mockResolvedValue(session("operator"))
    listTemplateTestRecipients.mockResolvedValue([
      { id: "019a0000-0000-7000-8000-0000000000ee", email: "ada@example.com" },
    ])
    const response = await GET(
      new Request(
        `http://localhost/api/templates/test-recipients?email_type=thank_you&offer_id=${offerId}`
      )
    )
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      data: [
        {
          id: "019a0000-0000-7000-8000-0000000000ee",
          email: "ada@example.com",
        },
      ],
    })
    expect(listTemplateTestRecipients).toHaveBeenCalledWith({
      emailType: "thank_you",
      offerId,
    })
  })

  it("lists the default bucket when no offer is given", async () => {
    getSession.mockResolvedValue(session("operator"))
    listTemplateTestRecipients.mockResolvedValue([])
    const response = await GET(
      new Request(
        "http://localhost/api/templates/test-recipients?email_type=engagement"
      )
    )
    expect(response.status).toBe(200)
    expect(listTemplateTestRecipients).toHaveBeenCalledWith({
      emailType: "engagement",
      offerId: null,
    })
  })
})
