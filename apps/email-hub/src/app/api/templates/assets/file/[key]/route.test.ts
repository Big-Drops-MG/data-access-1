import { Readable } from "node:stream"

import { beforeEach, describe, expect, it, vi } from "vitest"

const getSession = vi.hoisted(() => vi.fn())
const getTemplateAssetStorage = vi.hoisted(() => vi.fn())

vi.mock("@/lib/auth", () => ({ getSession }))
vi.mock("@/lib/template-assets/storage", () => ({
  getTemplateAssetStorage,
}))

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

describe("GET /api/templates/assets/file/{key}", () => {
  beforeEach(() => {
    getSession.mockReset()
    getTemplateAssetStorage.mockReset()
  })

  it("serves a local png stream", async () => {
    getSession.mockResolvedValue(session("viewer"))
    getTemplateAssetStorage.mockReturnValue({
      put: vi.fn(),
      delete: vi.fn(),
      openLocalStream: () => Readable.from([Buffer.from("png-bytes")]),
    })

    const key = encodeURIComponent("templates/library/demo.png")
    const response = await GET(
      new Request(`http://localhost/api/templates/assets/file/${key}`),
      { params: Promise.resolve({ key }) }
    )

    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("image/png")
    expect(await response.text()).toBe("png-bytes")
  })

  it("rejects path traversal keys", async () => {
    getSession.mockResolvedValue(session("viewer"))

    const response = await GET(
      new Request("http://localhost/api/templates/assets/file/..%2Fsecret"),
      { params: Promise.resolve({ key: encodeURIComponent("../secret") }) }
    )

    expect(response.status).toBe(400)
    expect(getTemplateAssetStorage).not.toHaveBeenCalled()
  })

  it("returns not found when local serving is unavailable", async () => {
    getSession.mockResolvedValue(session("viewer"))
    getTemplateAssetStorage.mockReturnValue({
      put: vi.fn(),
      delete: vi.fn(),
    })

    const response = await GET(
      new Request(
        "http://localhost/api/templates/assets/file/templates%2Flibrary%2Fa.jpg"
      ),
      {
        params: Promise.resolve({
          key: encodeURIComponent("templates/library/a.jpg"),
        }),
      }
    )

    expect(response.status).toBe(404)
  })
})
