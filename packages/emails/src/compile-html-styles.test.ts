import { describe, expect, it } from "vitest"

import { compileTemplateSource } from "./compile-template.js"
import { renderEmailTemplate } from "./render-email.js"
import { TemplateRenderError } from "./template-render-error.js"

const UNSUBSCRIBE = "https://example.com/unsubscribe/alex"
const ADDRESS = "1 Market Street, San Francisco, CA 94105"

const quotifiiHtml = `<div style="background-color:#e8eef5;margin:0;padding:24px 12px;font-family:Helvetica, Arial, sans-serif;">
  <div style="max-width:600px;margin:0 auto;background-color:#ffffff;border-radius:4px;overflow:hidden;">
    <div style="padding:28px 32px 8px;text-align:center;">
      <p style="margin:0;color:#002b7f;font-size:22px;font-weight:700;letter-spacing:0.02em;">quotifii</p>
    </div>
    <div style="padding:16px 40px 8px;text-align:center;">
      <h1 style="margin:0 0 16px;color:#1a1a1a;font-size:28px;font-weight:700;line-height:1.25;">
        Thanks for Putting Your Trust in Quotifii!
      </h1>
      <p style="margin:0;color:#5a6570;font-size:15px;line-height:1.55;">
        Your request has been successfully submitted.
      </p>
    </div>
    <div style="margin:28px 0 0;padding:28px 32px 24px;background-color:#002b7f;text-align:center;">
      <p style="margin:0 0 16px;color:#ffffff;font-size:16px;line-height:1.4;">
        If you would like to speak with someone right away, call:
      </p>
      <p style="margin:0;background-color:#f26a21;border-radius:999px;color:#ffffff;display:inline-block;font-size:20px;font-weight:700;padding:14px 28px;">
        1-(888)-916-3700
      </p>
    </div>
    <div style="padding:32px 24px 8px;text-align:center;">
      <h2 style="margin:0 0 24px;color:#1a1a1a;font-size:22px;font-weight:700;line-height:1.3;">
        More Ways to Save and Stay Protected
      </h2>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
        <tr>
          <td width="33.33%" style="padding:0 8px;text-align:center;vertical-align:top;">
            <p style="margin:0;color:#1a1a1a;font-size:13px;font-weight:600;line-height:1.35;">Multi-Vehicle Savings</p>
          </td>
          <td width="33.33%" style="padding:0 8px;text-align:center;vertical-align:top;">
            <p style="margin:0;color:#1a1a1a;font-size:13px;font-weight:600;line-height:1.35;">Safe Driver Discounts</p>
          </td>
          <td width="33.33%" style="padding:0 8px;text-align:center;vertical-align:top;">
            <p style="margin:0;color:#1a1a1a;font-size:13px;font-weight:600;line-height:1.35;">24/7 Roadside Assistance</p>
          </td>
        </tr>
      </table>
    </div>
    <div style="max-width:600px;margin:16px auto 0;">
      <p style="margin:0;color:#6b7280;font-size:12px;line-height:1.5;text-align:center;">
        If you no longer wish to receive emails from us, you can
        <a href="{{unsubscribe_url}}" style="color:#5b9bd5;text-decoration:underline;">unsubscribe here</a>.
      </p>
      <p style="margin:12px 0 0;color:#6b7280;font-size:12px;line-height:1.5;text-align:center;">
        {{postal_address}}
      </p>
    </div>
  </div>
</div>`

describe("HTML template styles and tables", () => {
  it("compiles and renders styled Quotifii HTML", async () => {
    expect(() => compileTemplateSource(quotifiiHtml)).not.toThrow()
    const rendered = await renderEmailTemplate({
      source: quotifiiHtml,
      unsubscribeUrl: UNSUBSCRIBE,
      postalAddress: ADDRESS,
      mergeData: {
        unsubscribe_url: UNSUBSCRIBE,
        postal_address: ADDRESS,
      },
      appendFooter: false,
    })
    expect(rendered.html).toContain("Quotifii")
    expect(rendered.html).toContain("1-(888)-916-3700")
    expect(rendered.html).toContain(UNSUBSCRIBE)
    expect(rendered.html).toContain(ADDRESS)
  })

  it("still rejects script tags and unsafe style values", () => {
    expect(() =>
      compileTemplateSource(`<p style="color:expression(alert(1))">x</p>`)
    ).toThrow(TemplateRenderError)
    expect(() =>
      compileTemplateSource(`<div><script>alert(1)</script></div>`)
    ).toThrow(TemplateRenderError)
  })
})
