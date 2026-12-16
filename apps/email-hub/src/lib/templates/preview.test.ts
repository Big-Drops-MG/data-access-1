import { describe, expect, it } from "vitest"

import { TemplateRenderError } from "@workspace/emails/render"

import {
  missingTagPlaceholder,
  previewTemplateRenderErrorMessage,
} from "./preview"

describe("previewTemplateRenderErrorMessage", () => {
  it("prefers the sandbox error text", () => {
    expect(
      previewTemplateRenderErrorMessage(
        new TemplateRenderError(
          "unsupported_source",
          "Style property is not allowed: overflow"
        )
      )
    ).toBe("Style property is not allowed: overflow")
  })

  it("uses a clear timeout message", () => {
    expect(
      previewTemplateRenderErrorMessage(
        new TemplateRenderError("timeout", "Render timed out")
      )
    ).toBe("Preview timed out while rendering the template")
  })

  it("falls back when the error has no message", () => {
    expect(
      previewTemplateRenderErrorMessage(
        new TemplateRenderError("merge_data", "   ")
      )
    ).toBe("A merge tag could not be filled with a valid value")
  })

  it("falls back for a silent worker crash", () => {
    expect(
      previewTemplateRenderErrorMessage(
        new TemplateRenderError("worker_crashed", "  ")
      )
    ).toBe("Template render worker failed to start")
  })
})

describe("missingTagPlaceholder", () => {
  it("keeps text placeholders for body copy", () => {
    expect(
      missingTagPlaceholder(
        "first_name",
        "Hello",
        "<Text>Hi {{first_name}}</Text>"
      )
    ).toBe("[missing:first_name]")
  })

  it("uses a safe https placeholder for src and href merge tags", () => {
    expect(
      missingTagPlaceholder(
        "quotifii_logo",
        "",
        '<Img src="{{quotifii_logo}}" alt="Logo" />'
      )
    ).toBe("https://example.com/preview/missing/quotifii_logo")
    expect(
      missingTagPlaceholder(
        "cta_url",
        "",
        '<Button href="{{cta_url}}">Open</Button>'
      )
    ).toBe("https://example.com/preview/missing/cta_url")
  })
})
