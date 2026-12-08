import { beforeEach, describe, expect, it, vi } from "vitest"

import { decryptSeedCredentials } from "./seed-credentials.js"
import {
  loadSeedAccounts,
  parseSeedAccountsFile,
  seedAccountLoadEntrySchema,
} from "./seed-accounts-load.js"

const KEY = "v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="

describe("seed accounts load", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("parses a JSON array of seed accounts", () => {
    const entries = parseSeedAccountsFile(
      JSON.stringify([
        {
          provider: "gmail",
          address: "Seed@Example.com",
          host: "imap.gmail.com",
          password: "secret",
        },
      ])
    )
    expect(entries).toHaveLength(1)
    expect(entries[0]?.address).toBe("Seed@Example.com")
  })

  it("rejects a non-array seed accounts file", () => {
    expect(() => parseSeedAccountsFile("{}")).toThrow(
      "Seed accounts file must be a JSON array"
    )
  })

  it("applies mailbox defaults and optional overrides", () => {
    const parsed = seedAccountLoadEntrySchema.parse({
      provider: "Outlook",
      address: "Seed@Example.com",
      host: "outlook.office365.com",
      port: 143,
      secure: false,
      user: "alias@example.com",
      password: "secret",
      inboxMailbox: "Inbox",
      spamMailbox: "Junk Email",
      promotionsMailbox: "Promotions",
      status: "paused",
    })
    expect(parsed).toMatchObject({
      provider: "outlook",
      address: "seed@example.com",
      status: "paused",
      credentials: {
        host: "outlook.office365.com",
        port: 143,
        secure: false,
        user: "alias@example.com",
        inboxMailbox: "Inbox",
        spamMailbox: "Junk Email",
        promotionsMailbox: "Promotions",
      },
    })
  })

  it("requires an encryption key", async () => {
    await expect(
      loadSeedAccounts([] as never, [], { encryptionKey: "   " })
    ).rejects.toThrow("APP_ENCRYPTION_KEY is required to load seed accounts")
  })

  it("defaults now when omitted", async () => {
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => []),
          })),
        })),
      })),
      insert: vi.fn(() => ({
        values: vi.fn(async () => undefined),
      })),
      update: vi.fn(),
    }

    const result = await loadSeedAccounts(
      db as never,
      [
        {
          provider: "aol",
          address: "seed.aol@example.com",
          host: "imap.aol.com",
          password: "secret",
        },
      ],
      { encryptionKey: KEY }
    )

    expect(result.addresses).toEqual(["seed.aol@example.com"])
  })

  it("inserts encrypted credential_ref rows for new accounts", async () => {
    const inserted: unknown[] = []
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => []),
          })),
        })),
      })),
      insert: vi.fn(() => ({
        values: vi.fn(async (values: unknown) => {
          inserted.push(values)
        }),
      })),
      update: vi.fn(),
    }

    const result = await loadSeedAccounts(
      db as never,
      [
        {
          provider: "gmail",
          address: "seed@example.com",
          host: "imap.gmail.com",
          password: "secret",
        },
      ],
      { encryptionKey: KEY, now: new Date("2026-12-03T12:00:00.000Z") }
    )

    expect(result.upserted).toBe(1)
    expect(inserted).toHaveLength(1)
    const row = inserted[0] as {
      address: string
      credentialRef: string
      provider: string
    }
    expect(row.address).toBe("seed@example.com")
    expect(row.provider).toBe("gmail")
    expect(decryptSeedCredentials(row.credentialRef, KEY)).toMatchObject({
      host: "imap.gmail.com",
      password: "secret",
      spamMailbox: "[Gmail]/Spam",
    })
    expect(db.update).not.toHaveBeenCalled()
  })

  it("updates encrypted credential_ref for existing accounts", async () => {
    const updated: unknown[] = []
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => [{ id: "seed_existing" }]),
          })),
        })),
      })),
      insert: vi.fn(),
      update: vi.fn(() => ({
        set: vi.fn((values: unknown) => ({
          where: vi.fn(async () => {
            updated.push(values)
          }),
        })),
      })),
    }

    const result = await loadSeedAccounts(
      db as never,
      [
        {
          provider: "yahoo",
          address: "seed@example.com",
          host: "imap.mail.yahoo.com",
          password: "rotated",
          status: "inactive",
        },
      ],
      { encryptionKey: KEY, now: new Date("2026-12-03T12:00:00.000Z") }
    )

    expect(result.upserted).toBe(1)
    expect(db.insert).not.toHaveBeenCalled()
    expect(updated).toHaveLength(1)
    const row = updated[0] as {
      provider: string
      status: string
      credentialRef: string
    }
    expect(row.provider).toBe("yahoo")
    expect(row.status).toBe("inactive")
    expect(decryptSeedCredentials(row.credentialRef, KEY).password).toBe(
      "rotated"
    )
  })
})
