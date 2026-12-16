import { describe, expect, it } from "vitest"

import { TemplateRenderError } from "@workspace/emails/render"

import { previewTemplateRenderErrorMessage } from "./preview"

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
})
