import { beforeEach, describe, expect, it, vi } from "vitest"

const getSession = vi.hoisted(() => vi.fn())
const updateTemplateAssetAlias = vi.hoisted(() => vi.fn())
const deleteTemplateAsset = vi.hoisted(() => vi.fn())

vi.mock("@/lib/auth", () => ({ getSession }))
vi.mock("@/lib/template-assets/service", () => ({
  updateTemplateAssetAlias,
  deleteTemplateAsset,
}))

import { DELETE, PATCH } from "./route"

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

const assetId = "019a0000-0000-7000-8000-0000000000cc"

describe("PATCH/DELETE /api/templates/assets/{id}", () => {
  beforeEach(() => {
    getSession.mockReset()
    updateTemplateAssetAlias.mockReset()
    deleteTemplateAsset.mockReset()
  })

  it("rejects a viewer on patch", async () => {
    getSession.mockResolvedValue(session("viewer"))

    const response = await PATCH(
      new Request(`http://localhost/api/templates/assets/${assetId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ alias: "banner" }),
      }),
      { params: Promise.resolve({ id: assetId }) }
    )

    expect(response.status).toBe(403)
    expect(updateTemplateAssetAlias).not.toHaveBeenCalled()
  })

  it("updates the alias for an operator", async () => {
    getSession.mockResolvedValue(session("operator"))
    updateTemplateAssetAlias.mockResolvedValue({
      id: assetId,
      alias: "banner",
    })

    const response = await PATCH(
      new Request(`http://localhost/api/templates/assets/${assetId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ alias: "banner" }),
      }),
      { params: Promise.resolve({ id: assetId }) }
    )

    expect(response.status).toBe(200)
    expect(updateTemplateAssetAlias).toHaveBeenCalledWith(assetId, "banner")
  })

  it("rejects an empty alias", async () => {
    getSession.mockResolvedValue(session("operator"))

    const response = await PATCH(
      new Request(`http://localhost/api/templates/assets/${assetId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ alias: "  " }),
      }),
      { params: Promise.resolve({ id: assetId }) }
    )

    expect(response.status).toBe(422)
    expect(updateTemplateAssetAlias).not.toHaveBeenCalled()
  })

  it("deletes for an operator", async () => {
    getSession.mockResolvedValue(session("operator"))
    deleteTemplateAsset.mockResolvedValue(undefined)

    const response = await DELETE(
      new Request(`http://localhost/api/templates/assets/${assetId}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: assetId }) }
    )

    expect(response.status).toBe(204)
    expect(deleteTemplateAsset).toHaveBeenCalledWith(assetId)
  })

  it("deletes an asset saved with a version-4 id", async () => {
    getSession.mockResolvedValue(session("operator"))
    deleteTemplateAsset.mockResolvedValue(undefined)
    const legacyId = "4d53ad90-2bd1-434d-a6ff-3dc26fa56724"

    const response = await DELETE(
      new Request(`http://localhost/api/templates/assets/${legacyId}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: legacyId }) }
    )

    expect(response.status).toBe(204)
    expect(deleteTemplateAsset).toHaveBeenCalledWith(legacyId)
  })

  it("rejects a malformed id on delete", async () => {
    getSession.mockResolvedValue(session("operator"))

    const response = await DELETE(
      new Request("http://localhost/api/templates/assets/not-a-uuid", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: "not-a-uuid" }) }
    )

    expect(response.status).toBe(422)
    expect(deleteTemplateAsset).not.toHaveBeenCalled()
  })
})
