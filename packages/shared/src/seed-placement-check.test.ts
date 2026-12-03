import { beforeEach, describe, expect, it, vi } from "vitest"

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

describe("seed placement helpers", () => {
  it("normalizes Message-ID values", () => {
    expect(normalizeMailMessageId("<Abc@ses.amazonaws.com>")).toBe(
      "abc@ses.amazonaws.com"
    )
    expect(normalizeMailMessageId("  XYZ  ")).toBe("xyz")
  })

  it("prefers inbox over spam for the same id", () => {
    const index = buildMailboxMessageIndex([
      {
        messageId: "<id-1>",
        sesMessageId: null,
        internalDate: NOW,
        placement: "spam",
      },
      {
        messageId: "<id-1>",
        sesMessageId: "id-1",
        internalDate: NOW,
        placement: "inbox",
      },
    ])
    expect(index.get("id-1")).toBe("inbox")
  })
})

describe("processSeedPlacementCheckJob", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("writes inbox and missing result rows for a test mailbox", async () => {
    const credentialRef = encryptSeedCredentials(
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

    expect(result.results_written).toBe(2)
    expect(result.missing).toBe(1)
    expect(inserted).toEqual([
      expect.objectContaining({
        messageId: "msg_inbox",
        seedAccountId: "seed_1",
        placement: "inbox",
        source: "imap_direct",
      }),
      expect.objectContaining({
        messageId: "msg_missing",
        seedAccountId: "seed_1",
        placement: "missing",
        source: "imap_direct",
      }),
    ])
    expect(accountUpdates).toContainEqual(
      expect.objectContaining({ lastCheckedAt: NOW })
    )
  })
})
