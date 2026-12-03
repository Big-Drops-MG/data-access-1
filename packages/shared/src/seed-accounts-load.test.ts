import { beforeEach, describe, expect, it, vi } from "vitest"

import { decryptSeedCredentials } from "./seed-credentials.js"
import {
  loadSeedAccounts,
  parseSeedAccountsFile,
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

  it("upserts encrypted credential_ref rows", async () => {
    const inserted: unknown[] = []
    const updated: unknown[] = []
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
      update: vi.fn(() => ({
        set: vi.fn(() => ({
          where: vi.fn(async (value: unknown) => {
            updated.push(value)
          }),
        })),
      })),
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
    expect(updated).toHaveLength(0)
  })
})
