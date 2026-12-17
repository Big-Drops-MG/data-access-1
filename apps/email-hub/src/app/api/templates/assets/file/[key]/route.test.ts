import { Readable } from "node:stream"

import { beforeEach, describe, expect, it, vi } from "vitest"

const getTemplateAssetStorage = vi.hoisted(() => vi.fn())

vi.mock("@/lib/template-assets/storage", () => ({
  getTemplateAssetStorage,
}))

import { GET } from "./route"

describe("GET /api/templates/assets/file/{key}", () => {
  beforeEach(() => {
    getTemplateAssetStorage.mockReset()
  })

  it("serves a png stream without a session", async () => {
    getTemplateAssetStorage.mockReturnValue({
      put: vi.fn(),
      delete: vi.fn(),
      openStream: async () => Readable.from([Buffer.from("png-bytes")]),
    })

    const key = encodeURIComponent("templates/library/demo.png")
    const response = await GET(
      new Request(`http://localhost/api/templates/assets/file/${key}`),
      { params: Promise.resolve({ key }) }
    )

    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("image/png")
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable"
    )
    expect(await response.text()).toBe("png-bytes")
  })

  it("rejects path traversal keys", async () => {
    const response = await GET(
      new Request("http://localhost/api/templates/assets/file/..%2Fsecret"),
      { params: Promise.resolve({ key: encodeURIComponent("../secret") }) }
    )

    expect(response.status).toBe(400)
    expect(getTemplateAssetStorage).not.toHaveBeenCalled()
  })

  it("returns not found when the object is missing", async () => {
    getTemplateAssetStorage.mockReturnValue({
      put: vi.fn(),
      delete: vi.fn(),
      openStream: async () => {
        const { AppError } = await import("@workspace/shared")
        throw AppError.notFound([
          { path: "key", message: "Asset file not found" },
        ])
      },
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
