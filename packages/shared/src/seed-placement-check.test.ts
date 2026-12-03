import { beforeEach, describe, expect, it, vi } from "vitest"

import { AppEncryptionError } from "./app-encryption.js"
import { encryptSeedCredentials } from "./seed-credentials.js"
import {
  buildMailboxMessageIndex,
  normalizeMailMessageId,
  processSeedPlacementCheckJob,
  type SeedMailboxClient,
} from "./seed-placement-check.js"

const KEY = "v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
const NOW = new Date("2026-12-03T15:00:00.000Z")

vi.mock("@workspace/logger", () => ({
  getContextLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}))

function encryptAccount() {
  return encryptSeedCredentials(
    {
      host: "imap.test",
      port: 993,
      secure: true,
      user: "seed@example.com",
      password: "secret",
      inboxMailbox: "INBOX",
      spamMailbox: "Junk",
    },
    KEY
  )
}

describe("seed placement helpers", () => {
  it("normalizes Message-ID values", () => {
    expect(normalizeMailMessageId("<Abc@ses.amazonaws.com>")).toBe(
      "abc@ses.amazonaws.com"
    )
    expect(normalizeMailMessageId("  XYZ  ")).toBe("xyz")
    expect(normalizeMailMessageId(null)).toBeNull()
    expect(normalizeMailMessageId("   ")).toBeNull()
    expect(normalizeMailMessageId("<>")).toBeNull()
  })

  it("prefers inbox over promotions and spam for the same id", () => {
    const index = buildMailboxMessageIndex([
      {
        messageId: "<id-1>",
        sesMessageId: null,
        internalDate: NOW,
        placement: "spam",
      },
      {
        messageId: null,
        sesMessageId: "id-1",
        internalDate: NOW,
        placement: "promotions",
      },
      {
        messageId: "<id-1>",
        sesMessageId: "id-1",
        internalDate: NOW,
        placement: "inbox",
      },
      {
        messageId: null,
        sesMessageId: null,
        internalDate: NOW,
        placement: "spam",
      },
    ])
    expect(index.get("id-1")).toBe("inbox")
  })
})

describe("processSeedPlacementCheckJob", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("uses the default lookback window when now is omitted", async () => {
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(async () => []),
        })),
      })),
      insert: vi.fn(),
      update: vi.fn(),
    }

    const result = await processSeedPlacementCheckJob(
      {},
      {
        db: db as never,
        encryptionKey: KEY,
        mailbox: { listRecentMessages: vi.fn() },
      }
    )

    expect(result).toEqual({
      accounts: 0,
      checked: 0,
      results_written: 0,
      missing: 0,
      errors: 0,
    })
  })

  it("writes inbox and missing result rows for a test mailbox", async () => {
    const credentialRef = encryptAccount()
    const inserted: Array<{
      messageId: string
      seedAccountId: string
      placement: string
      source: string
    }> = []
    const accountUpdates: unknown[] = []

    const db = {
      select: vi
        .fn()
        .mockImplementationOnce(() => ({
          from: vi.fn(() => ({
            where: vi.fn(async () => [
              {
                id: "seed_1",
                provider: "gmail",
                address: "seed@example.com",
                credentialRef,
                status: "active",
              },
            ]),
          })),
        }))
        .mockImplementationOnce(() => ({
          from: vi.fn(() => ({
            innerJoin: vi.fn(() => ({
              where: vi.fn(async () => [
                {
                  id: "msg_inbox",
                  sesMessageId: "ses-inbox-1",
                },
                {
                  id: "msg_missing",
                  sesMessageId: "ses-missing-1",
                },
                {
                  id: "msg_blank",
                  sesMessageId: null,
                },
              ]),
            })),
          })),
        })),
      insert: vi.fn(() => ({
        values: vi.fn(async (values: (typeof inserted)[number]) => {
          inserted.push(values)
        }),
      })),
      update: vi.fn(() => ({
        set: vi.fn((values: unknown) => ({
          where: vi.fn(async () => {
            accountUpdates.push(values)
          }),
        })),
      })),
    }

    const mailbox: SeedMailboxClient = {
      listRecentMessages: vi.fn(async () => [
        {
          messageId: "<ses-inbox-1>",
          sesMessageId: "ses-inbox-1",
          internalDate: NOW,
          placement: "inbox" as const,
        },
      ]),
    }

    const result = await processSeedPlacementCheckJob(
      {},
      {
        db: db as never,
        encryptionKey: KEY,
        mailbox,
        now: NOW,
      }
    )

    expect(result.results_written).toBe(3)
    expect(result.missing).toBe(2)
    expect(inserted).toEqual([
      expect.objectContaining({
        messageId: "msg_inbox",
        placement: "inbox",
        source: "imap_direct",
      }),
      expect.objectContaining({
        messageId: "msg_missing",
        placement: "missing",
      }),
      expect.objectContaining({
        messageId: "msg_blank",
        placement: "missing",
      }),
    ])
    expect(accountUpdates).toContainEqual(
      expect.objectContaining({ lastCheckedAt: NOW })
    )
  })

  it("marks the account failed when credentials cannot be decrypted", async () => {
    const updates: unknown[] = []
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(async () => [
            {
              id: "seed_bad",
              provider: "gmail",
              address: "seed@example.com",
              credentialRef: "not-encrypted",
              status: "active",
            },
          ]),
        })),
      })),
      insert: vi.fn(),
      update: vi.fn(() => ({
        set: vi.fn((values: unknown) => ({
          where: vi.fn(async () => {
            updates.push(values)
          }),
        })),
      })),
    }

    const result = await processSeedPlacementCheckJob(
      {},
      {
        db: db as never,
        encryptionKey: KEY,
        mailbox: { listRecentMessages: vi.fn() },
        now: NOW,
      }
    )

    expect(result.errors).toBe(1)
    expect(result.results_written).toBe(0)
    expect(db.insert).not.toHaveBeenCalled()
    expect(updates).toContainEqual(
      expect.objectContaining({ status: "failed", updatedAt: NOW })
    )
  })

  it("marks the account failed on permanent mailbox auth errors", async () => {
    const updates: unknown[] = []
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(async () => [
            {
              id: "seed_auth",
              provider: "gmail",
              address: "seed@example.com",
              credentialRef: encryptAccount(),
              status: "active",
            },
          ]),
        })),
      })),
      insert: vi.fn(),
      update: vi.fn(() => ({
        set: vi.fn((values: unknown) => ({
          where: vi.fn(async () => {
            updates.push(values)
          }),
        })),
      })),
    }

    const result = await processSeedPlacementCheckJob(
      {},
      {
        db: db as never,
        encryptionKey: KEY,
        mailbox: {
          listRecentMessages: vi.fn(async () => {
            throw new Error("LOGIN failed: authentication")
          }),
        },
        now: NOW,
      }
    )

    expect(result.errors).toBe(1)
    expect(updates).toContainEqual(
      expect.objectContaining({ status: "failed" })
    )
  })

  it("rethrows transient mailbox failures", async () => {
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(async () => [
            {
              id: "seed_temp",
              provider: "gmail",
              address: "seed@example.com",
              credentialRef: encryptAccount(),
              status: "active",
            },
          ]),
        })),
      })),
      insert: vi.fn(),
      update: vi.fn(),
    }

    await expect(
      processSeedPlacementCheckJob(
        {},
        {
          db: db as never,
          encryptionKey: KEY,
          mailbox: {
            listRecentMessages: vi.fn(async () => {
              throw new Error("socket hang up")
            }),
          },
          now: NOW,
        }
      )
    ).rejects.toThrow("socket hang up")
  })

  it("treats AppEncryptionError mailbox failures as permanent", async () => {
    const updates: unknown[] = []
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(async () => [
            {
              id: "seed_enc",
              provider: "gmail",
              address: "seed@example.com",
              credentialRef: encryptAccount(),
              status: "active",
            },
          ]),
        })),
      })),
      insert: vi.fn(),
      update: vi.fn(() => ({
        set: vi.fn((values: unknown) => ({
          where: vi.fn(async () => {
            updates.push(values)
          }),
        })),
      })),
    }

    const result = await processSeedPlacementCheckJob(
      {},
      {
        db: db as never,
        encryptionKey: KEY,
        mailbox: {
          listRecentMessages: vi.fn(async () => {
            throw new AppEncryptionError("bad key")
          }),
        },
        now: NOW,
      }
    )

    expect(result.errors).toBe(1)
    expect(updates).toContainEqual(
      expect.objectContaining({ status: "failed" })
    )
  })
})
