import { seedAccount } from "@workspace/db"
import { getDb, type Database } from "@workspace/db/client"
import { desc } from "drizzle-orm"

import {
  serializeSeedAccount,
  type SeedAccountListItemJson,
} from "@/lib/seeds/serialize"

export async function listSeedAccounts(
  db: Database = getDb()
): Promise<{ data: SeedAccountListItemJson[] }> {
  const rows = await db
    .select()
    .from(seedAccount)
    .orderBy(desc(seedAccount.updatedAt))

  return {
    data: rows.map(serializeSeedAccount),
  }
}
