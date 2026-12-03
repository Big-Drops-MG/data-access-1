import { z } from "zod"

import {
  decryptWithAppKey,
  encryptWithAppKey,
  readAppEncryptionKeyFromEnv,
} from "./app-encryption.js"

export const seedImapCredentialsSchema = z.object({
  host: z.string().trim().min(1),
  port: z.number().int().min(1).max(65535).default(993),
  secure: z.boolean().default(true),
  user: z.string().trim().min(1),
  password: z.string().min(1),
  inboxMailbox: z.string().trim().min(1).default("INBOX"),
  spamMailbox: z.string().trim().min(1).default("Junk"),
  promotionsMailbox: z.string().trim().min(1).optional(),
})

export type SeedImapCredentials = z.infer<typeof seedImapCredentialsSchema>

export const DEFAULT_SEED_MAILBOXES: Record<
  string,
  { inboxMailbox: string; spamMailbox: string; promotionsMailbox?: string }
> = {
  gmail: {
    inboxMailbox: "INBOX",
    spamMailbox: "[Gmail]/Spam",
  },
  yahoo: { inboxMailbox: "INBOX", spamMailbox: "Bulk Mail" },
  outlook: { inboxMailbox: "INBOX", spamMailbox: "Junk" },
  aol: { inboxMailbox: "INBOX", spamMailbox: "Spam" },
  icloud: { inboxMailbox: "INBOX", spamMailbox: "Junk" },
}

export function resolveDefaultMailboxes(provider: string): {
  inboxMailbox: string
  spamMailbox: string
  promotionsMailbox?: string
} {
  const key = provider.trim().toLowerCase()
  return (
    DEFAULT_SEED_MAILBOXES[key] ?? {
      inboxMailbox: "INBOX",
      spamMailbox: "Junk",
    }
  )
}

export function encryptSeedCredentials(
  credentials: SeedImapCredentials,
  rawKey: string = readAppEncryptionKeyFromEnv()
): string {
  const parsed = seedImapCredentialsSchema.parse(credentials)
  return encryptWithAppKey(JSON.stringify(parsed), rawKey)
}

export function decryptSeedCredentials(
  credentialRef: string,
  rawKey: string = readAppEncryptionKeyFromEnv()
): SeedImapCredentials {
  const plaintext = decryptWithAppKey(credentialRef, rawKey)
  let json: unknown
  try {
    json = JSON.parse(plaintext) as unknown
  } catch {
    throw new Error("Seed credential_ref is not valid JSON")
  }
  return seedImapCredentialsSchema.parse(json)
}
