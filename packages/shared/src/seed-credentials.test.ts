import { describe, expect, it } from "vitest"

import { encryptWithAppKey } from "./app-encryption.js"
import {
  decryptSeedCredentials,
  encryptSeedCredentials,
  resolveDefaultMailboxes,
} from "./seed-credentials.js"

const KEY = "v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="

describe("seed credentials", () => {
  it("encrypts and decrypts IMAP credentials with key id", () => {
    const encrypted = encryptSeedCredentials(
      {
        host: "imap.gmail.com",
        port: 993,
        secure: true,
        user: "seed@example.com",
        password: "app-password",
        inboxMailbox: "INBOX",
        spamMailbox: "[Gmail]/Spam",
      },
      KEY
    )

    expect(encrypted.startsWith("v1.")).toBe(true)
    expect(encrypted).not.toContain("app-password")

    const decrypted = decryptSeedCredentials(encrypted, KEY)
    expect(decrypted.host).toBe("imap.gmail.com")
    expect(decrypted.password).toBe("app-password")
    expect(decrypted.spamMailbox).toBe("[Gmail]/Spam")
  })

  it("resolves provider mailbox defaults and unknown providers", () => {
    expect(resolveDefaultMailboxes("Gmail").spamMailbox).toBe("[Gmail]/Spam")
    expect(resolveDefaultMailboxes("outlook").spamMailbox).toBe("Junk")
    expect(resolveDefaultMailboxes("custom-isp")).toEqual({
      inboxMailbox: "INBOX",
      spamMailbox: "Junk",
    })
  })

  it("rejects credential payloads that are not JSON objects", () => {
    const encrypted = encryptWithAppKey("not-json", KEY)
    expect(() => decryptSeedCredentials(encrypted, KEY)).toThrow(
      "Seed credential_ref is not valid JSON"
    )
  })
})
