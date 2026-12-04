import type { Database } from "@workspace/db/client"
import {
  processArohaaFeedbackSyncJob,
  type ArohaaFeedbackSyncEnv,
  type ArohaaFeedbackSyncJobData,
  type ArohaaFeedbackSyncResult,
} from "@workspace/shared"

export async function handleArohaaFeedbackSyncJob(
  data: ArohaaFeedbackSyncJobData,
  deps: {
    db: Database
    env: ArohaaFeedbackSyncEnv
  }
): Promise<ArohaaFeedbackSyncResult> {
  return processArohaaFeedbackSyncJob(data, {
    db: deps.db,
    env: deps.env,
  })
}
