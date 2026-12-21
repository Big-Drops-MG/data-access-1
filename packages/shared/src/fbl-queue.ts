import { getRequestId, isValidRequestId } from "@workspace/logger"
import type { JobsOptions, Queue } from "bullmq"

export const FBL_QUEUE_NAME = "fbl"
export const FBL_PARSE_JOB_NAME = "parse"

export type FblParseJobData = {
  id: string
  request_id?: string
}

export const FBL_PARSE_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: "exponential" as const, delay: 5000 },
  removeOnComplete: { age: 86_400, count: 10_000 },
  removeOnFail: { age: 1_209_600 },
} satisfies JobsOptions

export type FblQueueLike = Pick<Queue<FblParseJobData>, "add">

export async function enqueueFblParseJob(
  queue: FblQueueLike,
  id: string,
  requestId?: string
): Promise<void> {
  const data: FblParseJobData = { id }
  const resolved = requestId?.trim() || getRequestId()
  if (resolved && isValidRequestId(resolved)) {
    data.request_id = resolved
  }

  await queue.add(FBL_PARSE_JOB_NAME, data, {
    jobId: id,
    ...FBL_PARSE_JOB_OPTIONS,
  })
}
