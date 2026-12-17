import { describe, expect, it } from "vitest"

import {
  isTemplateAssetAlias,
  mergeDataFromTemplateAssets,
  rewriteTemplateAssetPublicUrl,
  rewriteTemplateAssetUrlsInSource,
  sanitizeTemplateAssetAlias,
} from "./template-asset-alias.js"

describe("isTemplateAssetAlias", () => {
  it("accepts merge-tag-safe names", () => {
    expect(isTemplateAssetAlias("brand_logo")).toBe(true)
    expect(isTemplateAssetAlias("_private")).toBe(true)
    expect(isTemplateAssetAlias("A1")).toBe(true)
  })

  it("rejects invalid names", () => {
    expect(isTemplateAssetAlias("")).toBe(false)
    expect(isTemplateAssetAlias("brand-logo")).toBe(false)
    expect(isTemplateAssetAlias("1logo")).toBe(false)
    expect(isTemplateAssetAlias("brand logo")).toBe(false)
    expect(isTemplateAssetAlias("a".repeat(65))).toBe(false)
  })
})

describe("sanitizeTemplateAssetAlias", () => {
  it("strips extensions and normalizes separators", () => {
    expect(sanitizeTemplateAssetAlias("brand-logo.png")).toBe("brand_logo")
    expect(sanitizeTemplateAssetAlias("Hero Banner.JPG")).toBe("Hero_Banner")
    expect(sanitizeTemplateAssetAlias("  shot.jpeg  ")).toBe("shot")
  })

  it("prefixes when the name would start with a digit", () => {
    expect(sanitizeTemplateAssetAlias("123logo.png")).toBe("_123logo")
  })

  it("falls back when nothing usable remains", () => {
    expect(sanitizeTemplateAssetAlias("...")).toBe("image")
    expect(sanitizeTemplateAssetAlias("")).toBe("image")
  })
})

describe("mergeDataFromTemplateAssets", () => {
  it("maps valid aliases to public urls and keeps the first duplicate", () => {
    expect(
      mergeDataFromTemplateAssets([
        { alias: "brand_logo", publicUrl: "https://cdn.example/a.png" },
        { alias: " brand_logo ", publicUrl: "https://cdn.example/b.png" },
        { alias: "bad-alias", publicUrl: "https://cdn.example/c.png" },
        { alias: "hero", publicUrl: "  " },
        { alias: "cta", publicUrl: " https://cdn.example/cta.png " },
      ])
    ).toEqual({
      brand_logo: "https://cdn.example/a.png",
      cta: "https://cdn.example/cta.png",
    })
  })

  it("rewrites proxied file urls when a public base is configured", () => {
    const previous = process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL
    process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL =
      "https://cdn.example/emailhub-backups"
    try {
      expect(
        mergeDataFromTemplateAssets([
          {
            alias: "logo",
            publicUrl:
              "https://emailhub-dev.example/api/templates/assets/file/templates%2Flibrary%2Fa.png",
          },
        ])
      ).toEqual({
        logo: "https://cdn.example/emailhub-backups/templates/library/a.png",
      })
    } finally {
      if (previous === undefined) {
        delete process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL
      } else {
        process.env.TEMPLATE_ASSETS_PUBLIC_BASE_URL = previous
      }
    }
  })
})

describe("rewriteTemplateAssetPublicUrl", () => {
  it("leaves urls unchanged without a public base", () => {
    const url =
      "https://hub.example/api/templates/assets/file/templates%2Fa.png"
    expect(rewriteTemplateAssetPublicUrl(url, undefined)).toBe(url)
    expect(rewriteTemplateAssetPublicUrl(url, "  ")).toBe(url)
  })

  it("maps file-route urls onto the public base", () => {
    expect(
      rewriteTemplateAssetPublicUrl(
        "https://hub.example/api/templates/assets/file/templates%2Flibrary%2Fa.png",
        "https://cdn.example/bucket/"
      )
    ).toBe("https://cdn.example/bucket/templates/library/a.png")
  })
})

describe("rewriteTemplateAssetUrlsInSource", () => {
  it("rewrites every embedded file-route asset url", () => {
    const source = `<Img src="https://hub.example/api/templates/assets/file/templates%2Fa.png" />`
    expect(
      rewriteTemplateAssetUrlsInSource(source, "https://cdn.example/b")
    ).toBe(`<Img src="https://cdn.example/b/templates/a.png" />`)
  })
})
