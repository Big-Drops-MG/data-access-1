import { beforeEach, describe, expect, it, vi } from "vitest"

const getSession = vi.hoisted(() => vi.fn())
const listTemplateAssets = vi.hoisted(() => vi.fn())
const createTemplateAsset = vi.hoisted(() => vi.fn())

vi.mock("@/lib/auth", () => ({ getSession }))
vi.mock("@/lib/template-assets/service", () => ({
  listTemplateAssets,
  createTemplateAsset,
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

describe("GET/POST /api/templates/assets", () => {
  beforeEach(() => {
    getSession.mockReset()
    listTemplateAssets.mockReset()
    createTemplateAsset.mockReset()
  })

  it("lists for a viewer", async () => {
    getSession.mockResolvedValue(session("viewer"))
    listTemplateAssets.mockResolvedValue({ data: [] })

    const response = await GET(
      new Request("http://localhost/api/templates/assets")
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ data: [] })
  })

  it("rejects a viewer on upload", async () => {
    getSession.mockResolvedValue(session("viewer"))
    const body = new FormData()
    body.set("file", new File([new Uint8Array([1])], "logo.png"))

    const response = await POST(
      new Request("http://localhost/api/templates/assets", {
        method: "POST",
        body,
      })
    )

    expect(response.status).toBe(403)
    expect(createTemplateAsset).not.toHaveBeenCalled()
  })

  it("rejects non-multipart posts", async () => {
    getSession.mockResolvedValue(session("operator"))

    const response = await POST(
      new Request("http://localhost/api/templates/assets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      })
    )

    expect(response.status).toBe(422)
  })

  it("uploads for an operator", async () => {
    getSession.mockResolvedValue(session("operator"))
    createTemplateAsset.mockResolvedValue({ id: "asset-1", alias: "logo" })

    const body = new FormData()
    const file = new File([new Uint8Array([1, 2, 3])], "logo.png", {
      type: "image/png",
    })
    body.set("file", file)
    body.set("alias", "logo")
    body.set("template_id", "019a0000-0000-7000-8000-0000000000aa")

    const response = await POST(
      new Request("http://localhost/api/templates/assets", {
        method: "POST",
        body,
      })
    )

    expect(response.status).toBe(201)
    expect(createTemplateAsset).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: session("operator").id,
        templateId: "019a0000-0000-7000-8000-0000000000aa",
        alias: "logo",
        file: expect.any(File),
      })
    )
    expect(createTemplateAsset.mock.calls[0]?.[0]?.file.name).toBe("logo.png")
  })

  it("rejects uploads without a file field", async () => {
    getSession.mockResolvedValue(session("operator"))
    const body = new FormData()
    body.set("alias", "logo")

    const response = await POST(
      new Request("http://localhost/api/templates/assets", {
        method: "POST",
        body,
      })
    )

    expect(response.status).toBe(422)
    expect(createTemplateAsset).not.toHaveBeenCalled()
  })
})
