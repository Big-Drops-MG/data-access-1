import { seedAccount } from "@workspace/db"
import type { Database } from "@workspace/db/client"
import { eq } from "drizzle-orm"
import { z } from "zod"

import { normaliseEmail } from "./email-format.js"
import {
  encryptSeedCredentials,
  resolveDefaultMailboxes,
  seedImapCredentialsSchema,
} from "./seed-credentials.js"

export const seedAccountLoadEntrySchema = z
  .object({
    provider: z.string().trim().min(1),
    address: z.string().trim().email(),
    host: z.string().trim().min(1),
    port: z.number().int().min(1).max(65535).optional(),
    secure: z.boolean().optional(),
    user: z.string().trim().min(1).optional(),
    password: z.string().min(1),
    inboxMailbox: z.string().trim().min(1).optional(),
    spamMailbox: z.string().trim().min(1).optional(),
    promotionsMailbox: z.string().trim().min(1).optional(),
    status: z
      .enum(["active", "inactive", "failed", "paused"])
      .optional()
      .default("active"),
  })
  .transform((entry) => {
    const defaults = resolveDefaultMailboxes(entry.provider)
    const credentials = seedImapCredentialsSchema.parse({
      host: entry.host,
      port: entry.port ?? 993,
      secure: entry.secure ?? true,
      user: entry.user ?? entry.address,
      password: entry.password,
      inboxMailbox: entry.inboxMailbox ?? defaults.inboxMailbox,
      spamMailbox: entry.spamMailbox ?? defaults.spamMailbox,
      ...(entry.promotionsMailbox || defaults.promotionsMailbox
        ? {
            promotionsMailbox:
              entry.promotionsMailbox ?? defaults.promotionsMailbox,
          }
        : {}),
    })
    return {
      provider: entry.provider.trim().toLowerCase(),
      address: normaliseEmail(entry.address),
      status: entry.status,
      credentials,
    }
  })

export type SeedAccountLoadEntryInput = z.input<
  typeof seedAccountLoadEntrySchema
>

export type LoadSeedAccountsResult = {
  upserted: number
  addresses: string[]
}

export async function loadSeedAccounts(
  db: Database,
  entries: readonly SeedAccountLoadEntryInput[],
  options: { encryptionKey: string; now?: Date } = {
    encryptionKey: "",
  }
): Promise<LoadSeedAccountsResult> {
  if (!options.encryptionKey.trim()) {
    throw new Error("APP_ENCRYPTION_KEY is required to load seed accounts")
  }
  const now = options.now ?? new Date()
  const addresses: string[] = []

  for (const raw of entries) {
    const entry = seedAccountLoadEntrySchema.parse(raw)
    const credentialRef = encryptSeedCredentials(
      entry.credentials,
      options.encryptionKey
    )

    const [existing] = await db
      .select({ id: seedAccount.id })
      .from(seedAccount)
      .where(eq(seedAccount.address, entry.address))
      .limit(1)

    if (existing) {
      await db
        .update(seedAccount)
        .set({
          provider: entry.provider,
          credentialRef,
          status: entry.status,
          updatedAt: now,
        })
        .where(eq(seedAccount.id, existing.id))
    } else {
      await db.insert(seedAccount).values({
        provider: entry.provider,
        address: entry.address,
        credentialRef,
        status: entry.status,
        createdAt: now,
        updatedAt: now,
      })
    }
    addresses.push(entry.address)
  }

  return { upserted: addresses.length, addresses }
}

export function parseSeedAccountsFile(
  raw: string
): SeedAccountLoadEntryInput[] {
  const parsed = JSON.parse(raw) as unknown
  if (!Array.isArray(parsed)) {
    throw new Error("Seed accounts file must be a JSON array")
  }
  return parsed as SeedAccountLoadEntryInput[]
}
