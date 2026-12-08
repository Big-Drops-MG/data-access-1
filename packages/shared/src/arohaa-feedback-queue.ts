import type { JobsOptions, Queue } from "bullmq"

import { formatEtDate } from "./time.js"
import { isDuplicateBullmqJob } from "./dispatch-queue.js"

export const AROHAA_FEEDBACK_SYNC_JOB_NAME = "arohaa-feedback-sync"

export type ArohaaFeedbackSyncTrigger = "scheduled" | "manual"

export type ArohaaFeedbackSyncJobData = {
  trigger?: ArohaaFeedbackSyncTrigger
  request_id?: string
  since?: string
}

export const AROHAA_FEEDBACK_SYNC_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 60_000 },
  removeOnComplete: { age: 86_400, count: 10_000 },
  removeOnFail: { age: 1_209_600 },
} satisfies JobsOptions

export function arohaaFeedbackSyncJobId(
  day: string = formatEtDate(new Date())
): string {
  return `arohaa-feedback-${day}`
}

type SyncQueue = Pick<Queue<ArohaaFeedbackSyncJobData>, "add" | "getJob">

export async function enqueueArohaaFeedbackSync(
  queue: SyncQueue,
  input: {
    trigger?: ArohaaFeedbackSyncTrigger
    requestId?: string
    since?: string
    now?: Date
  } = {}
): Promise<void> {
  const payload: ArohaaFeedbackSyncJobData = {
    trigger: input.trigger ?? "scheduled",
    request_id: input.requestId,
    since: input.since,
  }
  const jobId = arohaaFeedbackSyncJobId(formatEtDate(input.now ?? new Date()))

  try {
    await queue.add(AROHAA_FEEDBACK_SYNC_JOB_NAME, payload, {
      jobId,
      ...AROHAA_FEEDBACK_SYNC_JOB_OPTIONS,
    })
  } catch (error) {
    if (!isDuplicateBullmqJob(error)) {
      throw error
    }
  }
}

export function createEnqueueArohaaFeedbackSync(
  queue: SyncQueue
): (input?: {
  trigger?: ArohaaFeedbackSyncTrigger
  requestId?: string
  since?: string
  now?: Date
}) => Promise<void> {
  return (input) => enqueueArohaaFeedbackSync(queue, input)
}
