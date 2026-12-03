import { beforeEach, describe, expect, it, vi } from "vitest"

const connect = vi.fn(async () => undefined)
const logout = vi.fn(async () => undefined)
const close = vi.fn()
const getMailboxLock = vi.fn()
const search = vi.fn()
const fetch = vi.fn()

vi.mock("imapflow", () => ({
  ImapFlow: vi.fn(function MockImapFlow() {
    return {
      connect,
      logout,
      close,
      getMailboxLock,
      search,
      fetch,
    }
  }),
}))

describe("createImapSeedMailboxClient", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getMailboxLock.mockResolvedValue({ release: vi.fn() })
  })

  it("reads inbox and spam messages and extracts ids from headers", async () => {
    search.mockResolvedValue([1])
    fetch.mockImplementation(async function* () {
      yield {
        envelope: { messageId: "<env-id>" },
        internalDate: new Date("2026-12-03T12:00:00.000Z"),
        source: Buffer.from(
          "Message-ID: <ignored>\r\nX-SES-Message-ID: ses-123\r\n\r\nbody"
        ),
      }
    })

    const { createImapSeedMailboxClient } = await import("./seed-imap.js")
    const client = createImapSeedMailboxClient()
    const found = await client.listRecentMessages({
      credentials: {
        host: "imap.test",
        port: 993,
        secure: true,
        user: "seed@example.com",
        password: "secret",
        inboxMailbox: "INBOX",
        spamMailbox: "Junk",
        promotionsMailbox: "Promotions",
      },
      since: new Date("2026-12-02T12:00:00.000Z"),
    })

    expect(connect).toHaveBeenCalled()
    expect(getMailboxLock).toHaveBeenCalledWith("INBOX")
    expect(getMailboxLock).toHaveBeenCalledWith("Junk")
    expect(getMailboxLock).toHaveBeenCalledWith("Promotions")
    expect(found).toHaveLength(3)
    expect(found[0]).toMatchObject({
      messageId: "<env-id>",
      sesMessageId: "ses-123",
      placement: "inbox",
    })
    expect(logout).toHaveBeenCalled()
  })

  it("returns no messages when a mailbox search is empty", async () => {
    search.mockResolvedValue([])
    const { createImapSeedMailboxClient } = await import("./seed-imap.js")
    const client = createImapSeedMailboxClient()
    const found = await client.listRecentMessages({
      credentials: {
        host: "imap.test",
        port: 993,
        secure: true,
        user: "seed@example.com",
        password: "secret",
        inboxMailbox: "INBOX",
        spamMailbox: "Junk",
      },
      since: new Date("2026-12-02T12:00:00.000Z"),
    })
    expect(found).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it("closes the connection when logout fails", async () => {
    search.mockResolvedValue([])
    logout.mockRejectedValueOnce(new Error("already closed"))
    const { createImapSeedMailboxClient } = await import("./seed-imap.js")
    const client = createImapSeedMailboxClient()
    await client.listRecentMessages({
      credentials: {
        host: "imap.test",
        port: 993,
        secure: true,
        user: "seed@example.com",
        password: "secret",
        inboxMailbox: "INBOX",
        spamMailbox: "Junk",
      },
      since: new Date("2026-12-02T12:00:00.000Z"),
    })
    expect(close).toHaveBeenCalled()
  })
})
