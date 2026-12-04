import { getRequestId, isValidRequestId } from "@workspace/logger"
import type { JobsOptions, Queue } from "bullmq"

import { isDuplicateBullmqJob } from "./dispatch-queue.js"
import { formatEtDate } from "./time.js"
import { uuidSchema } from "./schemas.js"

export const EVERFLOW_REFRESH_JOB_NAME = "everflow-refresh"
export const EVERFLOW_REFRESH_WORKER_CONCURRENCY = 3

export type EverflowRefreshTrigger = "scheduled" | "manual"

export type EverflowRefreshJobData = {
  offer_id?: string
  trigger?: EverflowRefreshTrigger
  request_id?: string
}

export const EVERFLOW_REFRESH_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 60_000 },
  removeOnComplete: { age: 86_400, count: 10_000 },
  removeOnFail: { age: 1_209_600 },
} satisfies JobsOptions

export function everflowRefreshJobId(
  offerId: string,
  day: string = formatEtDate(new Date())
): string {
  return `everflow-${offerId}-${day}`
}

type SyncQueue = Pick<Queue<EverflowRefreshJobData>, "add" | "getJob">

export async function enqueueEverflowRefreshJob(
  queue: SyncQueue,
  input: {
    offerId: string
    trigger?: EverflowRefreshTrigger
    requestId?: string
    now?: Date
  }
): Promise<void> {
  const offerId = uuidSchema.parse(input.offerId)
  const trigger = input.trigger ?? "manual"
  const payload: EverflowRefreshJobData = {
    offer_id: offerId,
    trigger,
  }
  const resolved = input.requestId?.trim() || getRequestId()
  if (resolved && isValidRequestId(resolved)) {
    payload.request_id = resolved
  }

  const jobId = everflowRefreshJobId(
    offerId,
    formatEtDate(input.now ?? new Date())
  )
  try {
    await queue.add(EVERFLOW_REFRESH_JOB_NAME, payload, {
      jobId,
      ...EVERFLOW_REFRESH_JOB_OPTIONS,
    })
  } catch (error) {
    if (!isDuplicateBullmqJob(error)) {
      throw error
    }
  }
}

export function createEnqueueEverflowRefresh(
  queue: SyncQueue
): (input: {
  offerId: string
  trigger?: EverflowRefreshTrigger
  requestId?: string
  now?: Date
}) => Promise<void> {
  return (input) => enqueueEverflowRefreshJob(queue, input)
}
