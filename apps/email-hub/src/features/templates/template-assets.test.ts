import { describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api-client"
import {
  aliasFromFileName,
  assetCardFromRecord,
  createUploadingAssetCard,
  formatAssetBytes,
  TEMPLATE_ASSET_MAX_BYTES,
  templateAssetImgTag,
  uploadProgressPercent,
  uploadTemplateAsset,
  validateTemplateAssetFile,
  type UploadedTemplateAsset,
} from "./template-assets"

function file(name: string, type: string, size: number): File {
  const blob = new Blob([new Uint8Array(Math.max(size, 1))], { type })
  return new File([blob], name, { type })
}

const uploaded: UploadedTemplateAsset = {
  id: "asset-1",
  template_id: "template-1",
  alias: "logo",
  file_name: "logo.png",
  content_type: "image/png",
  size_bytes: 128,
  public_url: "https://cdn.example/logo.png",
  created_at: "2026-01-01T00:00:00.000Z",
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
  it("strips the extension and sanitizes to a merge-tag name", () => {
    expect(aliasFromFileName("hero-banner.png")).toBe("hero_banner")
    expect(aliasFromFileName("shot.jpeg")).toBe("shot")
    expect(aliasFromFileName("Brand Logo.png")).toBe("Brand_Logo")
  })
})

describe("createUploadingAssetCard", () => {
  it("starts an upload with a local preview and no public url", () => {
    vi.stubGlobal("URL", {
      createObjectURL: () => "blob:preview",
      revokeObjectURL: () => undefined,
    })
    vi.stubGlobal("crypto", { randomUUID: () => "local-1" })

    const asset = createUploadingAssetCard(file("logo.png", "image/png", 128))
    expect(asset).toMatchObject({
      id: "local-1",
      status: "uploading",
      progress: 0,
      alias: "logo",
      url: "",
      previewUrl: "blob:preview",
      persisted: false,
    })

    vi.unstubAllGlobals()
  })
})

describe("assetCardFromRecord", () => {
  it("uses the stored public url", () => {
    expect(assetCardFromRecord(uploaded)).toMatchObject({
      id: "asset-1",
      fileName: "logo.png",
      url: "https://cdn.example/logo.png",
      status: "ready",
      persisted: true,
    })
  })
})

describe("uploadProgressPercent", () => {
  it("caps a finished body at 95 until the response arrives", () => {
    expect(uploadProgressPercent(50, 100)).toBe(50)
    expect(uploadProgressPercent(100, 100)).toBe(95)
    expect(uploadProgressPercent(1, 0)).toBe(0)
  })
})

describe("templateAssetImgTag", () => {
  it("inserts a merge-tag src from the alias", () => {
    expect(templateAssetImgTag("brand_logo")).toBe(
      '<img src="{{brand_logo}}" alt="brand_logo" />'
    )
    expect(templateAssetImgTag("hero-banner.png")).toBe(
      '<img src="{{hero_banner}}" alt="hero_banner" />'
    )
  })
})

describe("uploadTemplateAsset", () => {
  it("posts the file and reports upload progress", async () => {
    const progress: number[] = []
    class FakeXhr {
      status = 201
      responseText = JSON.stringify(uploaded)
      withCredentials = false
      upload = {
        onprogress: null as
          | ((event: {
              lengthComputable: boolean
              loaded: number
              total: number
            }) => void)
          | null,
      }
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      onabort: (() => void) | null = null
      open = vi.fn()
      setRequestHeader = vi.fn()
      abort = vi.fn()
      getResponseHeader = vi.fn(() => null)
      send = vi.fn(() => {
        this.upload.onprogress?.({
          lengthComputable: true,
          loaded: 100,
          total: 100,
        })
        this.onload?.()
      })
    }
    vi.stubGlobal("XMLHttpRequest", FakeXhr)

    const result = await uploadTemplateAsset({
      file: file("logo.png", "image/png", 128),
      alias: "logo",
      templateId: "019a0000-0000-7000-8000-0000000000aa",
      onProgress: (percent) => progress.push(percent),
    })

    expect(progress).toEqual([95])
    expect(result.public_url).toBe("https://cdn.example/logo.png")
    vi.unstubAllGlobals()
  })

  it("rejects with the server message", async () => {
    class FakeXhr {
      status = 422
      statusText = "Unprocessable"
      responseText = JSON.stringify({
        error: {
          code: "validation_failed",
          message: "Only PNG and JPG images are allowed",
        },
      })
      withCredentials = false
      upload = { onprogress: null }
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      onabort: (() => void) | null = null
      open = vi.fn()
      setRequestHeader = vi.fn()
      abort = vi.fn()
      getResponseHeader = vi.fn(() => null)
      send = vi.fn(() => {
        this.onload?.()
      })
    }
    vi.stubGlobal("XMLHttpRequest", FakeXhr)

    await expect(
      uploadTemplateAsset({
        file: file("logo.gif", "image/gif", 32),
        alias: "logo",
        templateId: "019a0000-0000-7000-8000-0000000000aa",
      })
    ).rejects.toBeInstanceOf(ApiError)

    vi.unstubAllGlobals()
  })
})
