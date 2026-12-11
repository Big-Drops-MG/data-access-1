import type { SeedAccount } from "@workspace/db"

export type SeedAccountListItemJson = {
  id: string
  provider: string
  address: string
  status: SeedAccount["status"]
  last_checked_at: string | null
  created_at: string
  updated_at: string
}

export function serializeSeedAccount(
  row: SeedAccount
): SeedAccountListItemJson {
  return {
    id: row.id,
    provider: row.provider,
    address: row.address,
    status: row.status,
    last_checked_at: row.lastCheckedAt?.toISOString() ?? null,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  }
}
