import {
  message,
  recipient,
  seedAccount,
  seedPlacementResult,
} from "@workspace/db"
import type { Database } from "@workspace/db/client"
import { getContextLogger } from "@workspace/logger"
import { and, eq, gte, inArray } from "drizzle-orm"

import { AppEncryptionError } from "./app-encryption.js"
import {
  decryptSeedCredentials,
  type SeedImapCredentials,
} from "./seed-credentials.js"
import {
  SEED_PLACEMENT_CHECK_JOB_NAME,
  SEED_PLACEMENT_LOOKBACK_MS,
  type SeedPlacementCheckJobData,
} from "./seed-placement-check-queue.js"

export { SEED_PLACEMENT_CHECK_JOB_NAME }

export type SeedMailboxPlacement = "inbox" | "promotions" | "spam"

export type SeedMailboxMessage = {
  messageId: string | null
  sesMessageId: string | null
  internalDate: Date | null
  placement: SeedMailboxPlacement
}

export type SeedMailboxClient = {
  listRecentMessages: (input: {
    credentials: SeedImapCredentials
    since: Date
  }) => Promise<SeedMailboxMessage[]>
}

export type ProcessSeedPlacementCheckDeps = {
  db: Database
  encryptionKey: string
  mailbox: SeedMailboxClient
  now?: Date
  lookbackMs?: number
}

export type ProcessSeedPlacementCheckResult = {
  accounts: number
  checked: number
  results_written: number
  missing: number
  errors: number
}

const MATCHABLE_STATUSES = [
  "sent",
  "delivered",
  "bounced",
  "complained",
] as const

export function normalizeMailMessageId(
  value: string | null | undefined
): string | null {
  if (!value) {
    return null
  }
  const trimmed = value.trim()
  if (!trimmed) {
    return null
  }
  const unwrapped =
    trimmed.startsWith("<") && trimmed.endsWith(">")
      ? trimmed.slice(1, -1).trim()
      : trimmed
  return unwrapped.toLowerCase() || null
}

export function buildMailboxMessageIndex(
  found: readonly SeedMailboxMessage[]
): Map<string, SeedMailboxPlacement> {
  const index = new Map<string, SeedMailboxPlacement>()
  for (const item of found) {
    const keys = [
      normalizeMailMessageId(item.messageId),
      normalizeMailMessageId(item.sesMessageId),
    ]
    for (const key of keys) {
      if (!key) {
        continue
      }
      const existing = index.get(key)
      if (
        !existing ||
        placementRank(item.placement) < placementRank(existing)
      ) {
        index.set(key, item.placement)
      }
    }
  }
  return index
}

function placementRank(placement: SeedMailboxPlacement): number {
  if (placement === "inbox") {
    return 0
  }
  if (placement === "promotions") {
    return 1
  }
  return 2
}

export async function processSeedPlacementCheckJob(
  _data: SeedPlacementCheckJobData = {},
  deps: ProcessSeedPlacementCheckDeps
): Promise<ProcessSeedPlacementCheckResult> {
  const logger = getContextLogger()
  const now = deps.now ?? new Date()
  const lookbackMs = deps.lookbackMs ?? SEED_PLACEMENT_LOOKBACK_MS
  const since = new Date(now.getTime() - lookbackMs)

  const accounts = await deps.db
    .select()
    .from(seedAccount)
    .where(eq(seedAccount.status, "active"))

  let checked = 0
  let resultsWritten = 0
  let missing = 0
  let errors = 0

  for (const account of accounts) {
    checked += 1
    let credentials: SeedImapCredentials
    try {
      credentials = decryptSeedCredentials(
        account.credentialRef,
        deps.encryptionKey
      )
    } catch (error) {
      errors += 1
      logger.error(
        {
          event: "seed_placement.decrypt_failed",
          seed_account_id: account.id,
          provider: account.provider,
          err: error,
        },
        "Failed to decrypt seed account credentials"
      )
      await deps.db
        .update(seedAccount)
        .set({
          status: "failed",
          updatedAt: now,
        })
        .where(eq(seedAccount.id, account.id))
      continue
    }

    let found: SeedMailboxMessage[]
    try {
      found = await deps.mailbox.listRecentMessages({
        credentials,
        since,
      })
    } catch (error) {
      errors += 1
      const permanent =
        error instanceof AppEncryptionError ||
        (error instanceof Error &&
          /authentication|invalid credentials|login failed/i.test(
            error.message
          ))
      logger.error(
        {
          event: "seed_placement.mailbox_failed",
          seed_account_id: account.id,
          provider: account.provider,
          err: error,
        },
        "Failed to read seed mailbox"
      )
      if (permanent) {
        await deps.db
          .update(seedAccount)
          .set({
            status: "failed",
            updatedAt: now,
          })
          .where(eq(seedAccount.id, account.id))
        continue
      }
      throw error
    }

    const index = buildMailboxMessageIndex(found)
    const recentMessages = await deps.db
      .select({
        id: message.id,
        sesMessageId: message.sesMessageId,
      })
      .from(message)
      .innerJoin(recipient, eq(recipient.id, message.recipientId))
      .where(
        and(
          eq(recipient.email, account.address),
          gte(message.sentAt, since),
          inArray(message.status, [...MATCHABLE_STATUSES])
        )
      )

    for (const row of recentMessages) {
      const key = normalizeMailMessageId(row.sesMessageId)
      const placement = key ? (index.get(key) ?? "missing") : "missing"
      if (placement === "missing") {
        missing += 1
      }
      await deps.db.insert(seedPlacementResult).values({
        messageId: row.id,
        seedAccountId: account.id,
        placement,
        source: "imap_direct",
        checkedAt: now,
        createdAt: now,
      })
      resultsWritten += 1
    }

    await deps.db
      .update(seedAccount)
      .set({
        lastCheckedAt: now,
        updatedAt: now,
      })
      .where(eq(seedAccount.id, account.id))

    logger.info(
      {
        event: "seed_placement.account_checked",
        seed_account_id: account.id,
        provider: account.provider,
        mailbox_hits: found.length,
        results: recentMessages.length,
      },
      "Seed placement check completed for account"
    )
  }

  logger.info(
    {
      event: "seed_placement.completed",
      accounts: accounts.length,
      checked,
      results_written: resultsWritten,
      missing,
      errors,
    },
    "Seed placement check job completed"
  )

  return {
    accounts: accounts.length,
    checked,
    results_written: resultsWritten,
    missing,
    errors,
  }
}
