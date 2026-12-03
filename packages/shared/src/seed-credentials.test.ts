import { describe, expect, it } from "vitest"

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

  it("resolves provider mailbox defaults", () => {
    expect(resolveDefaultMailboxes("Gmail").spamMailbox).toBe("[Gmail]/Spam")
    expect(resolveDefaultMailboxes("outlook").spamMailbox).toBe("Junk")
  })
})
