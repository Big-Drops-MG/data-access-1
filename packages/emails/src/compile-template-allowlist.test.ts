import { describe, expect, it } from "vitest"

import { compileTemplateSource } from "./compile-template.js"
import { renderEmailTemplate } from "./render-email.js"
import { TemplateRenderError } from "./template-render-error.js"

const UNSUBSCRIBE = "https://example.com/unsubscribe/alex"
const ADDRESS = "1 Market Street, San Francisco, CA 94105"

describe("React Email template allowlist", () => {
  it("allows overflow styles and tel: button hrefs", async () => {
    const source = `import { Html, Head, Body, Container, Button, Text, Link } from "@react-email/components"
export default function Template() {
  return (
    <Html>
      <Head />
      <Body style={{ backgroundColor: "#e8eef5", margin: 0 }}>
        <Container style={{ maxWidth: "600px", overflow: "hidden", borderRadius: "4px" }}>
          <Button href="tel:+18889163700" style={{ backgroundColor: "#f26a21", color: "#ffffff" }}>
            1-(888)-916-3700
          </Button>
          <Text>
            <Link href="{{unsubscribe_url}}" style={{ color: "#5b9bd5" }}>unsubscribe here</Link>
          </Text>
          <Text>{{postal_address}}</Text>
        </Container>
      </Body>
    </Html>
  )
}`

    expect(() => compileTemplateSource(source)).not.toThrow()

    const rendered = await renderEmailTemplate({
      source,
      unsubscribeUrl: UNSUBSCRIBE,
      postalAddress: ADDRESS,
      mergeData: {
        unsubscribe_url: UNSUBSCRIBE,
        postal_address: ADDRESS,
      },
      appendFooter: false,
    })
    expect(rendered.html).toContain("tel:+18889163700")
    expect(rendered.html).toContain(UNSUBSCRIBE)
    expect(rendered.html).toContain(ADDRESS)
  })

  it("still rejects javascript: hrefs", () => {
    const source = `import { Html, Head, Body, Link } from "@react-email/components"
export default function Template() {
  return (
    <Html>
      <Head />
      <Body>
        <Link href="javascript:alert(1)">x</Link>
      </Body>
    </Html>
  )
}`
    expect(() => compileTemplateSource(source)).toThrow(TemplateRenderError)
  })
})
