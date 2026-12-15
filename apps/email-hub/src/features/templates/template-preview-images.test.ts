import { describe, expect, it, vi } from "vitest"

import {
  inlineTemplateAssetImages,
  previewAssetUrl,
} from "./template-preview-images"

const origin = "http://localhost:3000"
const asset =
  "http://localhost:3000/api/templates/assets/file/templates%2Flibrary%2Fa.png"

describe("previewAssetUrl", () => {
  it("keeps same-origin template asset urls", () => {
    expect(previewAssetUrl(asset, origin)).toBe(asset)
    expect(
      previewAssetUrl("/api/templates/assets/file/templates%2Fa.png", origin)
    ).toBe("http://localhost:3000/api/templates/assets/file/templates%2Fa.png")
  })

  it("leaves external, data, and other app urls alone", () => {
    expect(previewAssetUrl("https://cdn.example/a.png", origin)).toBeNull()
    expect(previewAssetUrl("data:image/png;base64,aaa", origin)).toBeNull()
    expect(previewAssetUrl("http://localhost:3000/logo.png", origin)).toBeNull()
    expect(previewAssetUrl("not a url", origin)).toBeNull()
  })
})

describe("inlineTemplateAssetImages", () => {
  it("replaces a template asset src with the loaded data url", async () => {
    const html = `<p>Hello</p><img alt="logo" src="${asset}" />`
    const load = vi.fn(async () => "data:image/png;base64,abc")

    const result = await inlineTemplateAssetImages(html, origin, load)

    expect(load).toHaveBeenCalledWith(asset)
    expect(result).toBe(
      '<p>Hello</p><img alt="logo" src="data:image/png;base64,abc" />'
    )
  })

  it("keeps the original src when the image cannot be loaded", async () => {
    const html = `<img src="${asset}">`
    const result = await inlineTemplateAssetImages(
      html,
      origin,
      async () => null
    )
    expect(result).toBe(html)
  })
})
