import { beforeEach, describe, expect, it, vi } from "vitest"

const getSession = vi.hoisted(() => vi.fn())
const updateEmailCategory = vi.hoisted(() => vi.fn())

vi.mock("@/lib/auth", () => ({ getSession }))
vi.mock("@/lib/email-categories/service", () => ({ updateEmailCategory }))

import { PATCH } from "./route"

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

const categoryId = "019a0000-0000-7000-8000-0000000000cc"

function patchRequest(id: string, body: unknown) {
  return PATCH(
    new Request(`http://localhost/api/email-categories/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  )
}

describe("PATCH /api/email-categories/{id}", () => {
  beforeEach(() => {
    getSession.mockReset()
    updateEmailCategory.mockReset()
  })

  it("rejects a viewer", async () => {
    getSession.mockResolvedValue(session("viewer"))

    const response = await patchRequest(categoryId, { name: "Digest" })

    expect(response.status).toBe(403)
    expect(updateEmailCategory).not.toHaveBeenCalled()
  })

  it("updates for an operator", async () => {
    getSession.mockResolvedValue(session("operator"))
    updateEmailCategory.mockResolvedValue({ id: categoryId, name: "Digest" })

    const response = await patchRequest(categoryId, {
      name: "Digest",
      is_active: false,
    })

    expect(response.status).toBe(200)
    expect(updateEmailCategory).toHaveBeenCalledWith(categoryId, {
      name: "Digest",
      is_active: false,
    })
  })

  it("rejects a malformed id", async () => {
    getSession.mockResolvedValue(session("operator"))

    const response = await patchRequest("not-a-uuid", { name: "Digest" })

    expect(response.status).toBe(422)
    expect(updateEmailCategory).not.toHaveBeenCalled()
  })

  it("rejects unknown fields", async () => {
    getSession.mockResolvedValue(session("operator"))

    const response = await patchRequest(categoryId, { key: "renamed" })

    expect(response.status).toBe(422)
    expect(updateEmailCategory).not.toHaveBeenCalled()
  })
})
