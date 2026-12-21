import { Queue } from "bullmq"

import {
  AppError,
  BULLMQ_PREFIX,
  FBL_QUEUE_NAME,
  type FblParseJobData,
} from "@workspace/shared"

let queue: Queue<FblParseJobData> | undefined

export function getFblQueue(): Queue<FblParseJobData> {
  const redisUrl = process.env.REDIS_URL?.trim()
  if (!redisUrl) {
    throw AppError.unavailable([
      { path: "queue", message: "FBL queue unavailable" },
    ])
  }

  if (!queue) {
    queue = new Queue<FblParseJobData>(FBL_QUEUE_NAME, {
      connection: {
        url: redisUrl,
        maxRetriesPerRequest: 1,
        connectTimeout: 2_000,
      },
      prefix: BULLMQ_PREFIX,
    })
  }

  return queue
}
