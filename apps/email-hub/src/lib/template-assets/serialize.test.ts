import { describe, expect, it } from "vitest"

import { serializeTemplateAsset } from "./serialize"
import { updateTemplateAssetSchema } from "./schemas"

describe("serializeTemplateAsset", () => {
  it("maps snake_case json fields", () => {
    expect(
      serializeTemplateAsset({
        id: "019a0000-0000-7000-8000-000000000001",
        templateId: null,
        alias: "logo",
        fileName: "logo.png",
        contentType: "image/png",
        sizeBytes: 12,
        s3Key: "templates/library/a.png",
        publicUrl: "https://cdn.example/a.png",
        createdBy: "019a0000-0000-7000-8000-000000000009",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      })
    ).toEqual({
      id: "019a0000-0000-7000-8000-000000000001",
      template_id: null,
      alias: "logo",
      file_name: "logo.png",
      content_type: "image/png",
      size_bytes: 12,
      s3_key: "templates/library/a.png",
      public_url: "https://cdn.example/a.png",
      created_at: "2026-01-01T00:00:00.000Z",
    })
  })
})

describe("updateTemplateAssetSchema", () => {
  it("trims and accepts merge-tag-safe alias updates", () => {
    expect(updateTemplateAssetSchema.parse({ alias: " brand_logo " })).toEqual({
      alias: "brand_logo",
    })
  })

  it("rejects an empty or invalid alias", () => {
    expect(() => updateTemplateAssetSchema.parse({ alias: " " })).toThrow()
    expect(() =>
      updateTemplateAssetSchema.parse({ alias: "brand-logo" })
    ).toThrow()
  })
})
