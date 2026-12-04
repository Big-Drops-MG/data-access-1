import { UnrecoverableError } from "bullmq"
import type { Queue } from "bullmq"

import type { Database } from "@workspace/db/client"
import {
  processEverflowRefreshJob,
  type EverflowRefreshEnv,
  type EverflowRefreshJobData,
  type EverflowRefreshResult,
} from "@workspace/shared"

export async function handleEverflowRefreshJob(
  data: EverflowRefreshJobData,
  deps: {
    db: Database
    env: EverflowRefreshEnv
    syncQueue: Pick<Queue<EverflowRefreshJobData>, "add" | "getJob">
  }
): Promise<EverflowRefreshResult> {
  return processEverflowRefreshJob(data, {
    db: deps.db,
    env: deps.env,
    syncQueue: deps.syncQueue,
    permanentFailure: (message) => new UnrecoverableError(message),
  })
}
