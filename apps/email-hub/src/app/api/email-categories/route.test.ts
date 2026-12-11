import { beforeEach, describe, expect, it, vi } from "vitest"

const getSession = vi.hoisted(() => vi.fn())
const listEmailCategories = vi.hoisted(() => vi.fn())
const createEmailCategory = vi.hoisted(() => vi.fn())

vi.mock("@/lib/auth", () => ({ getSession }))
vi.mock("@/lib/email-categories/service", () => ({
  listEmailCategories,
  createEmailCategory,
}))

import { GET, POST } from "./route"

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

function postRequest(body: unknown) {
  return new Request("http://localhost/api/email-categories", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("GET/POST /api/email-categories", () => {
  beforeEach(() => {
    getSession.mockReset()
    listEmailCategories.mockReset()
    createEmailCategory.mockReset()
  })

  it("lists for a viewer", async () => {
    getSession.mockResolvedValue(session("viewer"))
    listEmailCategories.mockResolvedValue({ data: [], frequency_rules: [] })

    const response = await GET(
      new Request("http://localhost/api/email-categories")
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ data: [], frequency_rules: [] })
  })

  it("rejects a viewer on create", async () => {
    getSession.mockResolvedValue(session("viewer"))

    const response = await POST(
      postRequest({
        key: "newsletter",
        name: "Newsletter",
        kind: "relationship",
      })
    )

    expect(response.status).toBe(403)
    expect(createEmailCategory).not.toHaveBeenCalled()
  })

  it("creates for an operator with defaults applied", async () => {
    getSession.mockResolvedValue(session("operator"))
    createEmailCategory.mockResolvedValue({ id: "cat-1", key: "newsletter" })

    const response = await POST(
      postRequest({
        key: " newsletter ",
        name: "Newsletter",
        kind: "relationship",
      })
    )

    expect(response.status).toBe(201)
    expect(createEmailCategory).toHaveBeenCalledWith(
      {
        key: "newsletter",
        name: "Newsletter",
        kind: "relationship",
        default_opted_in: true,
        is_active: true,
      },
      session("operator").id
    )
  })

  it("rejects an invalid key", async () => {
    getSession.mockResolvedValue(session("operator"))

    const response = await POST(
      postRequest({
        key: "News Letter",
        name: "Newsletter",
        kind: "relationship",
      })
    )

    expect(response.status).toBe(422)
    expect(createEmailCategory).not.toHaveBeenCalled()
  })
})
