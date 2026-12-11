import type { Database } from "@workspace/db/client"
import {
  processDigitalBulldogsSeedSyncJob,
  type DigitalBulldogsSeedSyncEnv,
  type DigitalBulldogsSeedSyncJobData,
  type DigitalBulldogsSeedSyncResult,
} from "@workspace/shared"

export async function handleDigitalBulldogsSeedSyncJob(
  data: DigitalBulldogsSeedSyncJobData,
  deps: {
    db: Database
    env: DigitalBulldogsSeedSyncEnv
  }
): Promise<DigitalBulldogsSeedSyncResult> {
  return processDigitalBulldogsSeedSyncJob(data, {
    db: deps.db,
    env: deps.env,
  })
}
