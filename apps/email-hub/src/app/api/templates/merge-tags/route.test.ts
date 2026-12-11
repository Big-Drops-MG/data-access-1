import { beforeEach, describe, expect, it, vi } from "vitest"

const getSession = vi.hoisted(() => vi.fn())
const rows = vi.hoisted(() => ({ value: [] as unknown[] }))
const limit = vi.hoisted(() => vi.fn())

vi.mock("@/lib/auth", () => ({ getSession }))
vi.mock("@workspace/db/client", () => {
  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: (count: number) => {
      limit(count)
      return Promise.resolve(rows.value)
    },
  }
  return { getDb: () => chain }
})

import { GET } from "./route"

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

describe("GET /api/templates/merge-tags", () => {
  beforeEach(() => {
    getSession.mockReset()
    limit.mockReset()
    rows.value = []
  })

  it("returns distinct sorted Arohaa answer keys", async () => {
    getSession.mockResolvedValue(session("viewer"))
    rows.value = [
      {
        responsePayload: {
          answers: [
            { key: "zip_code", value: "10001" },
            { key: "first_name", value: "Ada" },
            { key: "has space" },
            { key: 42 },
            null,
          ],
        },
      },
      {
        responsePayload: {
          answers: { first_name: "Ada", city: "Austin", "1bad": "x" },
        },
      },
      { responsePayload: { answers: "unexpected" } },
      { responsePayload: null },
      { responsePayload: "raw" },
    ]

    const response = await GET(
      new Request("http://localhost/api/templates/merge-tags")
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      data: ["city", "first_name", "zip_code"],
    })
    expect(limit).toHaveBeenCalledWith(500)
  })

  it("returns an empty list when there are no Arohaa submissions", async () => {
    getSession.mockResolvedValue(session("viewer"))

    const response = await GET(
      new Request("http://localhost/api/templates/merge-tags")
    )

    expect(await response.json()).toEqual({ data: [] })
  })

  it("rejects machine auth headers", async () => {
    const response = await GET(
      new Request("http://localhost/api/templates/merge-tags", {
        headers: { "x-key-id": "k1" },
      })
    )

    expect(response.status).toBe(401)
  })
})
