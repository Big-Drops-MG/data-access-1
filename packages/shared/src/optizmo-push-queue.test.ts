import { describe, expect, it, vi } from "vitest"

import {
  OPTIZMO_PUSH_JOB_OPTIONS,
  OPTIZMO_PUSH_OPTOUT_JOB_NAME,
  enqueueOptizmoPushOptoutJob,
  isOptizmoPushEnabled,
  optizmoPushJobId,
  processOptizmoPushOptoutJob,
} from "./optizmo-push-queue.js"

const SUPPRESSION_ID = "019a0000-0000-7000-8000-000000000001"
const OFFER_ID = "019a0000-0000-7000-8000-000000000002"
const RECIPIENT_ID = "019a0000-0000-7000-8000-000000000003"

function makeDb() {
  const where = vi.fn().mockResolvedValue(undefined)
  const set = vi.fn(() => ({ where }))
  const update = vi.fn(() => ({ set }))
  return { db: { update } as never, update, set, where }
}

describe("optizmo-push-queue", () => {
  it("detects whether OPTIZMO_PUSH_ENABLED is true", () => {
    expect(isOptizmoPushEnabled({})).toBe(false)
    expect(isOptizmoPushEnabled({ OPTIZMO_PUSH_ENABLED: "false" })).toBe(false)
    expect(isOptizmoPushEnabled({ OPTIZMO_PUSH_ENABLED: " TRUE " })).toBe(true)
  })

  it("builds deterministic job ids", () => {
    expect(optizmoPushJobId(SUPPRESSION_ID)).toBe(
      `optizmo-push-${SUPPRESSION_ID}`
    )
  })

  it("skips enqueueing when push is disabled", async () => {
    const add = vi.fn()
    const enqueued = await enqueueOptizmoPushOptoutJob(
      { add },
      {
        suppressionEntryId: SUPPRESSION_ID,
        offerId: OFFER_ID,
        recipientId: RECIPIENT_ID,
      },
      { OPTIZMO_PUSH_ENABLED: "false" }
    )
    expect(enqueued).toBe(false)
    expect(add).not.toHaveBeenCalled()
  })

  it("enqueues job with expected options when push is enabled", async () => {
    const add = vi.fn().mockResolvedValue(undefined)
    const enqueued = await enqueueOptizmoPushOptoutJob(
      { add },
      {
        suppressionEntryId: SUPPRESSION_ID,
        offerId: OFFER_ID,
        recipientId: RECIPIENT_ID,
      },
      { OPTIZMO_PUSH_ENABLED: "true" }
    )
    expect(enqueued).toBe(true)
    expect(add).toHaveBeenCalledWith(
      OPTIZMO_PUSH_OPTOUT_JOB_NAME,
      {
        suppressionEntryId: SUPPRESSION_ID,
        offerId: OFFER_ID,
        recipientId: RECIPIENT_ID,
      },
      {
        ...OPTIZMO_PUSH_JOB_OPTIONS,
        jobId: `optizmo-push-${SUPPRESSION_ID}`,
      }
    )
  })

  it("marks suppression entry skipped when processing with push disabled", async () => {
    const { db, set } = makeDb()
    const result = await processOptizmoPushOptoutJob(
      db,
      {
        suppressionEntryId: SUPPRESSION_ID,
        offerId: OFFER_ID,
        recipientId: RECIPIENT_ID,
      },
      { OPTIZMO_PUSH_ENABLED: "false" }
    )
    expect(result).toEqual({ status: "skipped" })
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ optizmoPushStatus: "skipped" })
    )
  })

  it("marks suppression entry failed when processing with push enabled", async () => {
    const { db, set } = makeDb()
    const result = await processOptizmoPushOptoutJob(
      db,
      {
        suppressionEntryId: SUPPRESSION_ID,
        offerId: OFFER_ID,
        recipientId: RECIPIENT_ID,
      },
      { OPTIZMO_PUSH_ENABLED: "true" }
    )
    expect(result).toEqual({ status: "unimplemented" })
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ optizmoPushStatus: "failed" })
    )
  })
})
