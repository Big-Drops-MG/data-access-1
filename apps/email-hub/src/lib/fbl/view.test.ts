import { describe, expect, it } from "vitest"

import {
  FBL_IFRAME_SANDBOX,
  buildFblSrcDoc,
  escapeHtml,
  isFblMessageUuid,
} from "@/lib/fbl/view"

describe("fbl view helpers", () => {
  it("escapes HTML special characters for plain-text fallback", () => {
    expect(escapeHtml(`<script>alert("x" & 'y')</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;"
    )
  })

  it("prefixes html bodies with base target=_blank", () => {
    const doc = buildFblSrcDoc({
      html: '<p><a href="https://senders.yahooinc.com/verify">Confirm</a></p>',
      text: "Confirm",
    })
    expect(doc).toContain('<base target="_blank" rel="noopener noreferrer">')
    expect(doc).toContain('href="https://senders.yahooinc.com/verify"')
  })

  it("renders escaped plain text inside pre when html is null", () => {
    const doc = buildFblSrcDoc({
      html: null,
      text: "Click <https://example.com/?a=1&b=2>",
    })
    expect(doc).toContain("<pre")
    expect(doc).toContain("&lt;https://example.com/?a=1&amp;b=2&gt;")
  })

  it("never enables scripts or same-origin on the iframe sandbox", () => {
    expect(FBL_IFRAME_SANDBOX).toBe(
      "allow-popups allow-popups-to-escape-sandbox"
    )
    expect(FBL_IFRAME_SANDBOX).not.toContain("allow-scripts")
    expect(FBL_IFRAME_SANDBOX).not.toContain("allow-same-origin")
  })

  it("validates UUID strings before DB lookup", () => {
    expect(isFblMessageUuid("71f27496-15e9-45bc-bace-c242d7b72499")).toBe(true)
    expect(isFblMessageUuid("not-a-uuid")).toBe(false)
  })
})
