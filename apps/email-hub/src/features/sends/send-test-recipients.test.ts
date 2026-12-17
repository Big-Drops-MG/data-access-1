import { describe, expect, it } from "vitest"

import {
  isSendTestRecipientEmail,
  SEND_TEST_RECIPIENT_EMAILS,
} from "./send-test-recipients"

describe("send test recipients", () => {
  it("exposes the staff allowlist", () => {
    expect(SEND_TEST_RECIPIENT_EMAILS).toEqual([
      "ishan@bigdropsmarketing.com",
      "sami@bigdropsmarketing.com",
      "yash@bigdropsmarketing.com",
      "sakshi@bigdropsmarketing.com",
    ])
  })

  it("accepts allowlisted addresses case-insensitively", () => {
    expect(isSendTestRecipientEmail("Sami@BigDropsMarketing.com")).toBe(true)
    expect(isSendTestRecipientEmail("outsider@example.com")).toBe(false)
  })
})
