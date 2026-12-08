import type { JobsOptions, Queue } from "bullmq"

import { isDuplicateBullmqJob } from "./dispatch-queue.js"
import { formatEtDate } from "./time.js"

export const DIGITAL_BULLDOGS_SEED_SYNC_JOB_NAME =
  "digital-bulldogs-seed-sync" as const

export type DigitalBulldogsSeedSyncTrigger = "scheduled" | "manual"

export type DigitalBulldogsSeedSyncJobData = {
  trigger?: DigitalBulldogsSeedSyncTrigger
  request_id?: string
}

export const DIGITAL_BULLDOGS_SEED_SYNC_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 60_000 },
  removeOnComplete: { age: 86_400, count: 10_000 },
  removeOnFail: { age: 1_209_600 },
} satisfies JobsOptions

export const DIGITAL_BULLDOGS_SEED_SYNC_INTERVAL_MS = 24 * 60 * 60_000

export function digitalBulldogsSeedSyncJobId(
  trigger: DigitalBulldogsSeedSyncTrigger = "scheduled",
  now: Date = new Date()
): string {
  if (trigger === "manual") {
    return `digital-bulldogs-seed-sync-manual-${now.getTime()}`
  }
  return `digital-bulldogs-seed-sync-${formatEtDate(now)}`
}

type SyncQueue = Pick<Queue<DigitalBulldogsSeedSyncJobData>, "add" | "getJob">

export async function enqueueDigitalBulldogsSeedSync(
  queue: SyncQueue,
  input: {
    trigger?: DigitalBulldogsSeedSyncTrigger
    requestId?: string
    now?: Date
  } = {}
): Promise<void> {
  const trigger = input.trigger ?? "scheduled"
  const payload: DigitalBulldogsSeedSyncJobData = {
    trigger,
    request_id: input.requestId,
  }
  const jobId = digitalBulldogsSeedSyncJobId(trigger, input.now ?? new Date())

  try {
    await queue.add(DIGITAL_BULLDOGS_SEED_SYNC_JOB_NAME, payload, {
      jobId,
      ...DIGITAL_BULLDOGS_SEED_SYNC_JOB_OPTIONS,
    })
  } catch (error) {
    if (!isDuplicateBullmqJob(error)) {
      throw error
    }
  }
}

export function createEnqueueDigitalBulldogsSeedSync(
  queue: SyncQueue
): (input?: {
  trigger?: DigitalBulldogsSeedSyncTrigger
  requestId?: string
  now?: Date
}) => Promise<void> {
  return (input) => enqueueDigitalBulldogsSeedSync(queue, input)
}
