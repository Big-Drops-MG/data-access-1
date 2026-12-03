import { ImapFlow } from "imapflow"

import type {
  SeedMailboxClient,
  SeedMailboxMessage,
  SeedMailboxPlacement,
} from "@workspace/shared"

function extractHeader(
  source: string | undefined,
  name: string
): string | null {
  if (!source) {
    return null
  }
  const pattern = new RegExp(`^${name}:\\s*(.+)$`, "im")
  const match = pattern.exec(source)
  return match?.[1]?.trim() || null
}

async function scanMailbox(
  client: ImapFlow,
  mailbox: string,
  placement: SeedMailboxPlacement,
  since: Date
): Promise<SeedMailboxMessage[]> {
  const lock = await client.getMailboxLock(mailbox)
  try {
    const results: SeedMailboxMessage[] = []
    const uids = await client.search({ since }, { uid: true })
    if (!uids || uids.length === 0) {
      return results
    }

    for await (const msg of client.fetch(
      uids,
      {
        uid: true,
        envelope: true,
        internalDate: true,
        source: { start: 0, maxLength: 16_384 },
      },
      { uid: true }
    )) {
      const sourceText =
        typeof msg.source === "string"
          ? msg.source
          : Buffer.isBuffer(msg.source)
            ? msg.source.toString("utf8")
            : undefined
      const messageId =
        msg.envelope?.messageId?.trim() ||
        extractHeader(sourceText, "Message-ID")
      const sesMessageId =
        extractHeader(sourceText, "X-SES-Message-ID") ||
        extractHeader(sourceText, "X-Amazon-Message-ID")
      results.push({
        messageId: messageId || null,
        sesMessageId: sesMessageId || null,
        internalDate: msg.internalDate ? new Date(msg.internalDate) : null,
        placement,
      })
    }
    return results
  } finally {
    lock.release()
  }
}

export function createImapSeedMailboxClient(): SeedMailboxClient {
  return {
    async listRecentMessages({ credentials, since }) {
      const client = new ImapFlow({
        host: credentials.host,
        port: credentials.port,
        secure: credentials.secure,
        auth: {
          user: credentials.user,
          pass: credentials.password,
        },
        logger: false,
      })

      try {
        await client.connect()
        const found: SeedMailboxMessage[] = []
        found.push(
          ...(await scanMailbox(
            client,
            credentials.inboxMailbox,
            "inbox",
            since
          ))
        )
        found.push(
          ...(await scanMailbox(client, credentials.spamMailbox, "spam", since))
        )
        if (credentials.promotionsMailbox) {
          found.push(
            ...(await scanMailbox(
              client,
              credentials.promotionsMailbox,
              "promotions",
              since
            ))
          )
        }
        return found
      } finally {
        try {
          await client.logout()
        } catch {
          client.close()
        }
      }
    },
  }
}
