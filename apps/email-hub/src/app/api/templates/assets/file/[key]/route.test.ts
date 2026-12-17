import { Readable } from "node:stream"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const getTemplateAssetStorage = vi.hoisted(() => vi.fn())
const isTemplateAssetS3Configured = vi.hoisted(() => vi.fn(() => false))

vi.mock("@/lib/template-assets/storage", () => ({
  getTemplateAssetStorage,
  isTemplateAssetS3Configured,
}))

import { GET } from "./route"

describe("GET /api/templates/assets/file/{key}", () => {
  const previousBase = process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL

  beforeEach(() => {
    getTemplateAssetStorage.mockReset()
    isTemplateAssetS3Configured.mockReset()
    isTemplateAssetS3Configured.mockReturnValue(false)
    delete process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL
  })

  afterEach(() => {
    if (previousBase === undefined) {
      delete process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL
    } else {
      process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL = previousBase
    }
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

  it("redirects to the public object URL when S3 public base is set", async () => {
    isTemplateAssetS3Configured.mockReturnValue(true)
    process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL =
      "https://cdn.example/emailhub-backups"

    const key = encodeURIComponent("templates/library/demo.png")
    const response = await GET(
      new Request(`http://localhost/api/templates/assets/file/${key}`),
      { params: Promise.resolve({ key }) }
    )

    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe(
      "https://cdn.example/emailhub-backups/templates/library/demo.png"
    )
    expect(getTemplateAssetStorage).not.toHaveBeenCalled()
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
