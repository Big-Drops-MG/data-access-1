import { describe, expect, it, vi } from "vitest"

import {
  aliasFromFileName,
  createTemplateAssetItem,
  formatAssetBytes,
  markTemplateAssetReady,
  TEMPLATE_ASSET_MAX_BYTES,
  validateTemplateAssetFile,
} from "./template-assets"

function file(name: string, type: string, size: number): File {
  const blob = new Blob([new Uint8Array(Math.max(size, 1))], { type })
  return new File([blob], name, { type })
}

describe("validateTemplateAssetFile", () => {
  it("accepts png and jpg under the size limit", () => {
    expect(
      validateTemplateAssetFile(file("hero.png", "image/png", 1024))
    ).toBeNull()
    expect(
      validateTemplateAssetFile(file("hero.jpg", "image/jpeg", 1024))
    ).toBeNull()
  })

  it("accepts jpeg by extension when mime is missing", () => {
    expect(validateTemplateAssetFile(file("shot.jpeg", "", 2048))).toBeNull()
  })

  it("rejects unsupported types", () => {
    expect(validateTemplateAssetFile(file("logo.gif", "image/gif", 1024))).toBe(
      "Only PNG and JPG images are allowed"
    )
    expect(
      validateTemplateAssetFile(file("logo.webp", "image/webp", 1024))
    ).toBe("Only PNG and JPG images are allowed")
  })

  it("rejects files over 5 MB", () => {
    expect(
      validateTemplateAssetFile(
        file("big.png", "image/png", TEMPLATE_ASSET_MAX_BYTES + 1)
      )
    ).toBe("Each image must be 5 MB or smaller")
  })
})

describe("formatAssetBytes", () => {
  it("formats common sizes", () => {
    expect(formatAssetBytes(512)).toBe("512 B")
    expect(formatAssetBytes(2048)).toBe("2.0 KB")
    expect(formatAssetBytes(5 * 1024 * 1024)).toBe("5.0 MB")
  })
})

describe("aliasFromFileName", () => {
  it("strips the extension", () => {
    expect(aliasFromFileName("hero-banner.png")).toBe("hero-banner")
    expect(aliasFromFileName("shot.jpeg")).toBe("shot")
  })
})

describe("createTemplateAssetItem", () => {
  it("starts uploading and becomes ready with a url", () => {
    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:preview",
      revokeObjectURL: () => undefined,
    })

    const asset = createTemplateAssetItem(file("logo.png", "image/png", 128))
    expect(asset.status).toBe("uploading")
    expect(asset.progress).toBe(0)
    expect(asset.alias).toBe("logo")
    expect(asset.url).toBe("")

    const ready = markTemplateAssetReady(asset)
    expect(ready.status).toBe("ready")
    expect(ready.progress).toBe(100)
    expect(ready.url).toBe("blob:preview")

    vi.unstubAllGlobals()
  })
})
